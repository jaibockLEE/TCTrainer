// Leaderboard client: a typed API client for /api/board/*, a small external store behind useLeaderboard(), and a
// localStorage cache so the last board still shows (with an "as of" time) when offline.
// Conventions copied from auth.ts: same-origin session cookie, X-TCT header on non-GET, an AbortController timeout,
// and a result type that never throws. Nothing here polls: data is fetched on open, on focus and by the refresh button,
// and never more often than once a minute (MIN_REFRESH_MS) except right after the learner's own change.
import { useSyncExternalStore } from 'react'
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@shared'
import { getAuthState, markExpired, subscribeAuth } from './auth'

// ---- types --------------------------------------------------------------------------------------

/** Why a call failed. 'full' and 'limit' are the two 409 answers; 'off' = 404 (the flag is off). */
export type BoardFailure =
  | 'network' | 'rate' | 'unavailable' | 'unauthorised' | 'bad_code' | 'full' | 'limit' | 'off' | 'forbidden' | 'bad_request' | 'other'
export type BoardResult<T> = { ok: true; data: T } | { ok: false; kind: BoardFailure }

export type BoardView = 'xp' | 'steady' | 'focus'
/** A group's weekly focus as members see it: the lessons (lesson ids like "2-3") only while it is switched on. */
export interface GroupFocus { enabled: boolean; lessons: string[] }
export interface BoardProfile {
  nickname: string
  defaultNickname: string
  customNickname: boolean
  avatar: string
  customNamesAllowed: boolean
}
/** A member's role in one group. The owner is always also an admin. */
export type GroupRole = 'owner' | 'admin' | 'member'
/** canManage: the server says the caller is an admin of THIS group (owner or group admin) or the super admin. */
export interface BoardGroup { id: string; name: string; role: GroupRole; memberCount: number; canManage: boolean; focus: GroupFocus }
export interface BoardMe {
  /** The caller's GLOBAL role from the server; only admins and the owner can create groups (group admins cannot). */
  role: 'user' | 'admin' | 'super'
  canCreateGroups: boolean
  profile: BoardProfile
  avatars: string[]
  groups: BoardGroup[]
  week: { start: string; xp: number; activeDays: number }
  limits: { maxGroups: number; memberCap: number }
}
export interface BoardRow { rank?: number; key: string; nickname: string; avatar: string; xp: number; activeDays: number; isMe: boolean }
export interface BoardData {
  group: { id: string; name: string; memberCount: number; shownCount?: number }
  week: string
  view: BoardView
  generatedAt: number
  /** Focus view only: the lessons in force for that week. */
  focus?: GroupFocus
  rows: BoardRow[]
  me: { key: string; nickname: string; avatar: string; xp: number; activeDays: number; rank?: number }
}
export interface Member { key: string; nickname: string; avatar: string; role: GroupRole; reported: boolean; isMe: boolean; underReview: boolean }
/** What an admin sees and edits (GET/PUT /api/board/groups/:id/focus). `from` is the Monday the setting started to apply. */
export interface FocusSettings {
  week: string
  canManage: boolean
  focus: GroupFocus & { from?: string | null }
  upcoming?: { enabled: boolean; lessons: string[]; from: string }
}
export interface FocusPatch { enabled: boolean; lessons: string[]; from: 'now' | 'next' }
export interface ProfilePatch { avatar?: string; nickname?: string | null }

export const MIN_REFRESH_MS = 60_000
/** Opening the Friends tab refetches when the data is older than this (background use keeps MIN_REFRESH_MS). */
export const OPEN_REFRESH_MS = 10_000
export const MAX_WEEKS_BACK = 8
const API_TIMEOUT_MS = 15000
const CACHE_KEY = 'tctrainer.board'
const MAX_CACHED_BOARDS = 12

// ---- safe storage (a copy of auth.ts: localStorage may throw; fall back to memory) ----------------

const memory = new Map<string, string>()
function storeGet(key: string): string | null {
  try { return localStorage.getItem(key) } catch { return memory.get(key) ?? null }
}
function storeSet(key: string, value: string) {
  try { localStorage.setItem(key, value) } catch { /* private mode or quota */ }
  memory.set(key, value)
}
function storeRemove(key: string) {
  try { localStorage.removeItem(key) } catch { /* ignore */ }
  memory.delete(key)
}

// ---- API client ---------------------------------------------------------------------------------

/** Maps an HTTP response to a failure kind. Exported for tests. */
export function mapBoardFailure(status: number, body: unknown): BoardFailure {
  const o = body && typeof body === 'object' ? (body as { error?: unknown; message?: unknown }) : {}
  if (o.error === 'bad_code') return 'bad_code'
  if (o.error === 'rate_limited' || status === 429) return 'rate'
  if (status === 401) return 'unauthorised'
  if (status === 404) return 'off'
  if (status === 403) return 'forbidden'
  if (status === 409) return typeof o.message === 'string' && /full/i.test(o.message) ? 'full' : 'limit'
  if (status === 400) return 'bad_request'
  if (status === 503) return 'unavailable'
  return 'other'
}

async function api<T>(method: string, path: string, body?: unknown): Promise<BoardResult<T>> {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), API_TIMEOUT_MS)
  try {
    const headers: Record<string, string> = {}
    if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(path, {
      method, headers, credentials: 'same-origin', signal: ctl.signal,
      // Never answer from the browser's HTTP cache: a board is only useful when it is current.
      cache: 'no-store',
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    let data: unknown = null
    try { data = await res.json() } catch { /* empty or non-JSON body */ }
    if (!res.ok) return { ok: false, kind: mapBoardFailure(res.status, data) }
    return { ok: true, data: data as T }
  } catch {
    return { ok: false, kind: 'network' }
  } finally {
    clearTimeout(timer)
  }
}

const enc = encodeURIComponent
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object'

const asLessons = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && /^[1-9]\d?-[1-9]\d?$/.test(x)) : [])
export function asFocus(f: unknown): GroupFocus {
  if (!isObj(f)) return { enabled: false, lessons: [] }
  const lessons = asLessons(f.lessons)
  return { enabled: f.enabled === true && lessons.length > 0, lessons }
}

export const asGroupRole = (r: unknown): GroupRole => (r === 'owner' ? 'owner' : r === 'admin' ? 'admin' : 'member')

function asGroup(g: unknown): BoardGroup | null {
  if (!isObj(g) || typeof g.id !== 'string' || typeof g.name !== 'string') return null
  return { id: g.id, name: g.name, role: asGroupRole(g.role), memberCount: Number(g.memberCount) || 0, canManage: g.canManage === true, focus: asFocus(g.focus) }
}

export function asFocusSettings(d: unknown): FocusSettings | null {
  if (!isObj(d) || !isObj(d.focus) || typeof d.week !== 'string') return null
  const f = d.focus
  const up = isObj(d.upcoming) && typeof d.upcoming.from === 'string' ? { ...asFocus(d.upcoming), from: d.upcoming.from } : undefined
  // The saved list is kept even while switched off (an admin can switch it back on), so read it without the enabled check.
  return {
    week: d.week,
    canManage: d.canManage === true,
    focus: { enabled: f.enabled === true, lessons: asLessons(f.lessons), from: typeof f.from === 'string' ? f.from : null },
    ...(up ? { upcoming: up } : {}),
  }
}

function asMe(d: unknown): BoardMe | null {
  if (!isObj(d) || !isObj(d.profile)) return null
  const p = d.profile
  const w = isObj(d.week) ? d.week : {}
  const l = isObj(d.limits) ? d.limits : {}
  const role = d.role === 'super' || d.role === 'admin' ? d.role : 'user'
  return {
    role,
    canCreateGroups: d.canCreateGroups === true,
    profile: {
      nickname: String(p.nickname ?? ''),
      defaultNickname: String(p.defaultNickname ?? p.nickname ?? ''), customNickname: p.customNickname === true,
      avatar: String(p.avatar ?? ''), customNamesAllowed: p.customNamesAllowed === true,
    },
    avatars: Array.isArray(d.avatars) ? d.avatars.filter((a): a is string => typeof a === 'string') : [],
    groups: (Array.isArray(d.groups) ? d.groups : []).map(asGroup).filter((g): g is BoardGroup => g !== null),
    week: { start: String(w.start ?? ''), xp: Number(w.xp) || 0, activeDays: Number(w.activeDays) || 0 },
    limits: { maxGroups: Number(l.maxGroups) || 5, memberCap: Number(l.memberCap) || 60 },
  }
}

function asBoard(d: unknown): BoardData | null {
  if (!isObj(d) || !isObj(d.group) || !isObj(d.me) || !Array.isArray(d.rows) || typeof d.week !== 'string') return null
  const row = (r: unknown): BoardRow | null => {
    if (!isObj(r) || typeof r.key !== 'string') return null
    return {
      ...(typeof r.rank === 'number' ? { rank: r.rank } : {}),
      key: r.key, nickname: String(r.nickname ?? ''), avatar: String(r.avatar ?? ''),
      xp: Number(r.xp) || 0, activeDays: Number(r.activeDays) || 0, isMe: r.isMe === true,
    }
  }
  const m = d.me
  return {
    group: { id: String(d.group.id), name: String(d.group.name ?? ''), memberCount: Number(d.group.memberCount) || 0, ...(typeof d.group.shownCount === 'number' ? { shownCount: d.group.shownCount } : {}) },
    week: d.week, view: d.view === 'steady' ? 'steady' : d.view === 'focus' ? 'focus' : 'xp', generatedAt: Number(d.generatedAt) || 0,
    ...(isObj(d.focus) ? { focus: asFocus(d.focus) } : {}),
    rows: d.rows.map(row).filter((r): r is BoardRow => r !== null),
    me: {
      key: String(m.key ?? ''), nickname: String(m.nickname ?? ''), avatar: String(m.avatar ?? ''),
      xp: Number(m.xp) || 0, activeDays: Number(m.activeDays) || 0,
      ...(typeof m.rank === 'number' ? { rank: m.rank } : {}),
    },
  }
}

async function parsed<T>(p: Promise<BoardResult<unknown>>, f: (d: unknown) => T | null): Promise<BoardResult<T>> {
  const res = await p
  if (!res.ok) return res
  const v = f(res.data)
  return v === null ? { ok: false, kind: 'other' } : { ok: true, data: v }
}

/** This device's local date (YYYY-MM-DD). */
const today = (d = new Date()): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
// Both reads say which day it is here, so the server shows the week this learner is in by their own calendar.
export const getBoardMe = () => parsed(api('GET', `/api/board/me?today=${today()}`), asMe)
export const putProfile = (patch: ProfilePatch) =>
  parsed(api('PUT', '/api/board/profile', patch), (d) => (isObj(d) && isObj(d.profile) ? asMe({ profile: d.profile })?.profile ?? null : null))
export const createGroup = (name: string) =>
  parsed(api('POST', '/api/board/groups', { name }), (d) => {
    const g = isObj(d) ? asGroup(d.group) : null
    return g && isObj(d) && typeof d.code === 'string' ? { group: g, code: d.code } : null
  })
/** `nickname`: the name the learner chose at join (the server validates it and applies it with the join, or refuses both). */
export const joinGroup = (code: string, nickname?: string, avatar?: string) =>
  parsed(api('POST', '/api/board/join', { code, ...(nickname ? { nickname } : {}), ...(avatar ? { avatar } : {}) }), (d) => (isObj(d) ? asGroup(d.group) : null))
export const leaveGroupApi = (id: string) => api<{ ok: true }>('POST', `/api/board/groups/${enc(id)}/leave`)
export const rotateCode = (id: string) =>
  parsed(api('POST', `/api/board/groups/${enc(id)}/rotate-code`), (d) => (isObj(d) && typeof d.code === 'string' ? d.code : null))
/** Admin-only: the current join code again (for the invite link). `null` = no stored copy yet: rotate the code once. */
export const revealInviteCode = (id: string) =>
  parsed(api('GET', `/api/board/groups/${enc(id)}/invite`), (d) =>
    isObj(d) && d.available === true && typeof d.code === 'string' ? { code: d.code } : isObj(d) && d.available === false ? { code: null } : null)
export const listMembers = (id: string) =>
  parsed(api('GET', `/api/board/groups/${enc(id)}/members`), (d) => {
    if (!isObj(d) || !Array.isArray(d.members)) return null
    return d.members.filter(isObj).map((m): Member => ({
      key: String(m.key), nickname: String(m.nickname ?? ''), avatar: String(m.avatar ?? ''),
      role: asGroupRole(m.role), reported: m.reported === true, isMe: m.isMe === true, underReview: m.underReview === true,
    }))
  })
/** A group an admin (or the owner) may manage, from GET /api/admin/groups. `mine`: they created it. */
export interface ManagedGroup { id: string; name: string; memberCount: number; mine: boolean }
export function asManagedGroups(d: unknown): ManagedGroup[] | null {
  if (!isObj(d) || !Array.isArray(d.groups)) return null
  return d.groups.filter(isObj).filter((g) => typeof g.id === 'string' && typeof g.name === 'string')
    .map((g) => ({ id: String(g.id), name: String(g.name), memberCount: Number(g.memberCount) || 0, mine: g.mine === true }))
}
/** Every group the caller may manage (the owner: all of them), whether or not they are a member. */
export const listManagedGroups = () => parsed(api('GET', '/api/admin/groups'), asManagedGroups)
export const getFocusSettings = (id: string) => parsed(api('GET', `/api/board/groups/${enc(id)}/focus`), asFocusSettings)
export const putFocusSettings = (id: string, patch: FocusPatch) => parsed(api('PUT', `/api/board/groups/${enc(id)}/focus`, patch), asFocusSettings)
export const removeMember = (id: string, key: string) => api<{ ok: true }>('DELETE', `/api/board/groups/${enc(id)}/members/${enc(key)}`)
/** Makes a member an admin of this group, or takes it away. The owner cannot be changed. */
export const setMemberRole = (id: string, key: string, role: 'admin' | 'member') =>
  api<{ ok: true; role: string }>('POST', `/api/board/groups/${enc(id)}/members/${enc(key)}/role`, { role })
/** Group admins: sets a member's nickname (the member can change it again themselves). */
export const renameMember = (id: string, key: string, nickname: string) =>
  api<{ ok: true; nickname: string }>('PUT', `/api/board/groups/${enc(id)}/members/${enc(key)}/nickname`, { nickname })
export const clearReport = (id: string, key: string) => api<{ ok: true }>('POST', `/api/board/groups/${enc(id)}/members/${enc(key)}/clear-report`)
export const reportMember = (id: string, key: string) => api<{ ok: true }>('POST', `/api/board/groups/${enc(id)}/report`, { key })
export const deleteMyBoardData = () => api<{ ok: true }>('DELETE', '/api/board/me')
export const getBoard = (group: string, week: string | null, view: BoardView) => {
  const q = new URLSearchParams({ group, view, today: today() })
  if (week) q.set('week', week)
  return parsed(api('GET', `/api/board?${q}`), asBoard)
}

// ---- cache --------------------------------------------------------------------------------------

interface Cache { me?: { at: number; data: BoardMe }; boards: Record<string, { at: number; data: BoardData }> }
export const boardKey = (group: string, week: string | null, view: BoardView) => `${group}|${week ?? 'current'}|${view}`

function readCache(): Cache {
  try {
    const raw = storeGet(CACHE_KEY)
    if (raw) {
      const c = JSON.parse(raw) as Partial<Cache> | null
      if (c && typeof c === 'object') {
        const boards: Cache['boards'] = {}
        if (c.boards && typeof c.boards === 'object') {
          for (const [k, v] of Object.entries(c.boards)) {
            const b = asBoard(v?.data)
            if (b && typeof v.at === 'number') boards[k] = { at: v.at, data: b }
          }
        }
        const me = c.me && typeof c.me.at === 'number' ? asMe(c.me.data) : null
        return { ...(me ? { me: { at: c.me!.at, data: me } } : {}), boards }
      }
    }
  } catch { /* corrupt cache: ignore */ }
  return { boards: {} }
}

function writeCache(c: Cache) {
  const keys = Object.keys(c.boards)
  if (keys.length > MAX_CACHED_BOARDS) {
    keys.sort((a, b) => c.boards[a]!.at - c.boards[b]!.at)
    for (const k of keys.slice(0, keys.length - MAX_CACHED_BOARDS)) delete c.boards[k]
  }
  storeSet(CACHE_KEY, JSON.stringify(c))
}

export function cacheBoard(key: string, data: BoardData, at: number) {
  const c = readCache()
  c.boards[key] = { at, data }
  writeCache(c)
}
export function cacheMe(data: BoardMe, at: number) {
  const c = readCache()
  c.me = { at, data }
  writeCache(c)
}
export const cachedBoard = (key: string) => readCache().boards[key] ?? null
export const cachedMe = () => readCache().me ?? null
export const clearBoardCache = () => storeRemove(CACHE_KEY)

// ---- throttle -----------------------------------------------------------------------------------

/** True when enough time has passed since the last fetch (or none has happened yet). */
export function refreshDue(lastAt: number | null, now: number, minGap = MIN_REFRESH_MS): boolean {
  return lastAt === null || now - lastAt >= minGap || now < lastAt
}

// ---- store --------------------------------------------------------------------------------------

export interface Selection { group: string | null; week: string | null; view: BoardView }
export interface BoardState {
  me: BoardMe | null
  /** When `me` was fetched (ms), live or from the cache. */
  meAt: number | null
  board: BoardData | null
  /** When this board was fetched by this device; `board.generatedAt` is the server's time. */
  boardAt: number | null
  /** The board on screen came from the cache because the network failed. */
  stale: boolean
  sel: Selection
  loading: boolean
  /** A mutation is running. */
  busy: boolean
  /** Failure of the last load or action. 'network' with `stale` data on screen means "offline". */
  error: BoardFailure | null
  /** True once a first load has finished (live or cache). */
  ready: boolean
}

const INITIAL: BoardState = {
  me: null, meAt: null, board: null, boardAt: null, stale: false, sel: { group: null, week: null, view: 'xp' },
  loading: false, busy: false, error: null, ready: false,
}
let state: BoardState = INITIAL
const listeners = new Set<() => void>()
function setState(patch: Partial<BoardState>) {
  state = { ...state, ...patch }
  for (const l of listeners) l()
}
export const getBoardState = () => state
export function subscribeBoard(l: () => void) { listeners.add(l); return () => { listeners.delete(l) } }
export function useLeaderboard(): BoardState {
  return useSyncExternalStore(subscribeBoard, getBoardState, getBoardState)
}

const lastFetch = { me: null as number | null, board: null as number | null, key: '' }
let inflight: Promise<void> | null = null

/** The group the board should show: the selected one when it still exists, else the first. */
export function pickGroup(groups: BoardGroup[], wanted: string | null): string | null {
  return groups.find((g) => g.id === wanted)?.id ?? groups[0]?.id ?? null
}

async function loadMe(now: number): Promise<BoardFailure | null> {
  const res = await getBoardMe()
  if (res.ok) {
    cacheMe(res.data, now)
    lastFetch.me = now
    setState({ me: res.data, meAt: now, sel: { ...state.sel, group: pickGroup(res.data.groups, state.sel.group) } })
    return null
  }
  const cached = cachedMe()
  if (!state.me && cached) {
    setState({ me: cached.data, meAt: cached.at, sel: { ...state.sel, group: pickGroup(cached.data.groups, state.sel.group) } })
  }
  return res.kind
}

async function loadBoardData(now: number): Promise<BoardFailure | null> {
  const { group, week, view } = state.sel
  if (!group) { setState({ board: null, boardAt: null, stale: false }); return null }
  const key = boardKey(group, week, view)
  const res = await getBoard(group, week, view)
  if (state.sel.group !== group || state.sel.week !== week || state.sel.view !== view) return null // the learner moved on
  if (res.ok) {
    cacheBoard(key, res.data, now)
    lastFetch.board = now
    lastFetch.key = key
    setState({ board: res.data, boardAt: now, stale: false })
    return null
  }
  const cached = cachedBoard(key)
  setState({ board: cached?.data ?? null, boardAt: cached?.at ?? null, stale: cached !== null })
  return res.kind
}

/**
 * Loads /me and the selected board. Skipped (returns false) when the last fetch was under `minGap` (a minute by default)
 * ago, unless `force`: the Refresh button and the learner's own changes use it. Never throws.
 */
export function refreshBoard(opts: { force?: boolean; now?: number; minGap?: number } = {}): Promise<boolean> {
  const now = opts.now ?? Date.now()
  const gap = opts.minGap ?? MIN_REFRESH_MS
  const key = state.sel.group ? boardKey(state.sel.group, state.sel.week, state.sel.view) : ''
  const fresh = !refreshDue(lastFetch.me, now, gap) && (!key || (lastFetch.key === key && !refreshDue(lastFetch.board, now, gap)))
  if (!opts.force && fresh && state.ready) return Promise.resolve(false)
  if (inflight) return opts.force ? inflight.then(() => refreshBoard(opts)) : inflight.then(() => false)
  setState({ loading: true })
  inflight = (async () => {
    const e1 = await loadMe(now)
    const e2 = e1 === null || e1 === 'network' ? await loadBoardData(now) : null
    const err = e1 ?? e2
    setState({ loading: false, ready: true, error: err })
    if (err === 'unauthorised') {
      markExpired()
    }
  })().finally(() => { inflight = null })
  return inflight.then(() => true)
}

/** Picks another group, week or view and loads it (from cache first, instantly). Selecting never waits on the network. */
export function select(patch: Partial<Selection>) {
  const sel = { ...state.sel, ...patch }
  const cached = sel.group ? cachedBoard(boardKey(sel.group, sel.week, sel.view)) : null
  setState({ sel, board: cached?.data ?? null, boardAt: cached?.at ?? null, stale: false })
  void refreshBoard({ force: !cached || refreshDue(cached.at, Date.now()) })
}

async function mutate<T>(run: () => Promise<BoardResult<T>>, after?: (data: T) => void): Promise<BoardResult<T>> {
  setState({ busy: true, error: null })
  const res = await run()
  if (res.ok) {
    after?.(res.data)
    setState({ busy: false })
    await refreshBoard({ force: true })
  } else {
    setState({ busy: false, error: res.kind === 'unauthorised' ? null : res.kind })
    if (res.kind === 'unauthorised') markExpired()
  }
  return res
}

export const saveProfile = (patch: ProfilePatch) => mutate(() => putProfile(patch))
export const createNewGroup = (name: string) =>
  mutate(() => createGroup(name), (d) => setState({ sel: { ...state.sel, group: d.group.id } }))
export const joinWithCode = (code: string, nickname?: string, avatar?: string) =>
  mutate(() => joinGroup(code, nickname, avatar), (g) => setState({ sel: { ...state.sel, group: g.id } }))
export const leaveGroup = (id: string) => mutate(() => leaveGroupApi(id), () => { if (state.sel.group === id) setState({ sel: { ...state.sel, group: null }, board: null }) })
/** Saves a group's focus (admins only), then refreshes /me so members' cards follow. */
export const saveGroupFocus = (id: string, patch: FocusPatch) => mutate(() => putFocusSettings(id, patch))
export const rotateGroupCode = (id: string) => mutate(() => rotateCode(id))
export const reportNickname = (id: string, key: string) => mutate(() => reportMember(id, key))
export const removeGroupMember = (id: string, key: string) => mutate(() => removeMember(id, key))
export const setGroupMemberRole = (id: string, key: string, role: 'admin' | 'member') => mutate(() => setMemberRole(id, key, role))
export const renameGroupMember = (id: string, key: string, nickname: string) => mutate(() => renameMember(id, key, nickname))
export const clearMemberReport =(id: string, key: string) => mutate(() => clearReport(id, key))
export const deleteMyData = () =>
  mutate(() => deleteMyBoardData(), () => { clearBoardCache(); setState({ board: null, boardAt: null, sel: { group: null, week: null, view: 'xp' } }) })

/** Forget everything held for the previous learner (sign-out). Does not touch study data or the server. */
export function resetBoard() {
  clearBoardCache()
  lastFetch.me = null; lastFetch.board = null; lastFetch.key = ''
  inflight = null
  state = INITIAL
  for (const l of listeners) l()
}

// A different learner (or nobody) must never see the previous learner's cached board.
subscribeAuth(() => { if (getAuthState().status === 'signed-out') resetBoard() })

/** Test helper. */
export function resetBoardForTests() {
  memory.clear()
  resetBoard()
  listeners.clear()
}
