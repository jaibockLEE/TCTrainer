// The client sync engine: pull the account's pages into the local rows, then push the pages (and new reviews) that
// changed here. Study never waits on it and nothing it does throws into the app. Local data is never deleted.
import Dexie from 'dexie'
import { MAX_PULL_LIMIT, MAX_PUSH_BYTES, MAX_PUSH_PAGES, SYNC_SCHEMA } from '@shared/constants'
import { jsonBytes, LESSONS_PAGE_ID, pageIdFromNumber, pageIdOfPage } from '@shared/pages'
import type { PageKind, PullResponse, PushResponse } from '@shared/types'
import { db as defaultDb } from '../db'
import { tr } from '../i18n'
import { notifyMasteryChanged } from '../mastery'
import { dirtyKey, getTracker, markAllDirty as markAllDirtyRows } from './dirty'
import { settingsPrefs, type PrefsStore } from './prefsStore'
import { applyServerPage, buildDirtyPages, buildReviewChunks, countUnsentReviews, type UploadPage } from './pages'
import { readState, readStateRow, updateState, type AppDb } from './state'
import { OFF_STATUS, syncStatusStore, type StatusStore } from './status'

export const PUSH_INTERVAL_MS = 30_000
export const PERIODIC_MS = 5 * 60_000
export const BACKOFF_BASE_MS = 30_000
export const BACKOFF_MAX_MS = 60 * 60_000
/** Quiet time after a lesson or review session before it is synced. */
export const ACTIVITY_DELAY_MS = 2_000
/** Room left in a push body for the envelope and per-page fields. */
const BODY_MARGIN = 2048

/** 30 s, 60 s, 120 s ... up to 1 h, for the n-th failure in a row (n >= 1). */
export function backoffDelay(failures: number): number {
  return Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** Math.max(0, failures - 1))
}

export interface Scheduler {
  set(fn: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export interface SyncEnv {
  addListener(type: 'visibilitychange' | 'online', fn: () => void): () => void
  isVisible(): boolean
}

export interface SyncEngineOptions {
  isSignedIn: () => boolean
  getDeviceId: () => string
  db?: AppDb
  fetchImpl?: typeof fetch
  now?: () => number
  schedule?: Scheduler
  env?: SyncEnv
  status?: StatusStore
  /** Where the synced lesson ticks and settings live (default: the app's Settings). */
  prefs?: PrefsStore
}

export interface SyncEngine {
  /** Starts the triggers and runs a first pass. Resolves when that pass is over (it never rejects). */
  start(): Promise<void>
  /** Stops the triggers and any pass in flight; status goes to 'off'. Local data and syncState are kept. */
  stop(): void
  /** Runs a pass now (or joins the one running). Without `force` pushes obey the 30 s limit and the backoff. */
  syncNow(opts?: { force?: boolean }): Promise<void>
  /** Marks every page dirty and every review unsent (after a restore, first sign-in or account reset). */
  markAllDirty(): Promise<void>
  /** Call after a lesson or review session ends. */
  notifyActivity(): void
  /** Hides the 'account was reset' and first-merge notices. */
  acknowledge(): void
  status: StatusStore
}

type ErrorKind = 'network' | 'auth' | 'upgrade' | 'server' | 'other'
class SyncError extends Error {
  kind: ErrorKind
  httpStatus: number
  constructor(kind: ErrorKind, httpStatus = 0, message = '') { super(message || kind); this.kind = kind; this.httpStatus = httpStatus }
}
class EpochChanged extends Error {
  epoch: number
  constructor(epoch: number) { super('epoch_changed'); this.epoch = epoch }
}
class Stopped extends Error {}

const browserScheduler: Scheduler = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
}

function browserEnv(): SyncEnv {
  return {
    addListener(type, fn) {
      const target: EventTarget | undefined = type === 'online' ? (typeof window !== 'undefined' ? window : undefined) : typeof document !== 'undefined' ? document : undefined
      if (!target) return () => undefined
      target.addEventListener(type, fn)
      return () => target.removeEventListener(type, fn)
    },
    isVisible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  }
}

interface Reply { status: number; json: Record<string, unknown> | null }

export function createSyncEngine(opts: SyncEngineOptions): SyncEngine {
  const db = opts.db ?? defaultDb
  const status = opts.status ?? syncStatusStore
  const now = opts.now ?? (() => Date.now())
  const sched = opts.schedule ?? browserScheduler
  const env = opts.env ?? browserEnv()
  const tracker = getTracker(db)
  const prefs = opts.prefs ?? settingsPrefs
  // A tick or a synced setting changed here: the lessons page is dirty (tracked even while signed out, like study rows).
  prefs.subscribe(() => tracker.add(dirtyKey('lessons', LESSONS_PAGE_ID)))
  const doFetch: typeof fetch = opts.fetchImpl ?? ((...a) => fetch(...a))

  let gen = 0
  let active = false
  let halted = false
  let running: Promise<void> | null = null
  let rerun = false
  let rerunForce = false
  let failures = 0
  let nextAllowedAt = 0
  let lastPushAt: number | undefined
  let loaded = false
  let retryTimer: unknown
  let periodicTimer: unknown
  let kickTimer: unknown
  let unsubs: (() => void)[] = []
  let pendingBusy = false

  // ---------------------------------------------------------------- status helpers

  async function refreshPending(): Promise<void> {
    if (pendingBusy || status.get().state === 'off') return
    pendingBusy = true
    try {
      const st = await readState(db)
      const unsent = await countUnsentReviews(db, st.reviewsChunk.lastPushedReviewId)
      status.set({ pending: tracker.size() + unsent })
    } catch { /* the count is only informational */ } finally { pendingBusy = false }
  }

  function clearTimers() {
    for (const t of [retryTimer, periodicTimer, kickTimer]) if (t !== undefined) sched.clear(t)
    retryTimer = periodicTimer = kickTimer = undefined
  }

  function detach() {
    clearTimers()
    unsubs.forEach((u) => u())
    unsubs = []
  }

  function schedulePeriodic() {
    if (periodicTimer !== undefined) sched.clear(periodicTimer)
    periodicTimer = sched.set(() => {
      periodicTimer = undefined
      if (!active) return
      if (env.isVisible()) void syncNow()
      schedulePeriodic()
    }, PERIODIC_MS)
  }

  /** A sync soon, but not before the push limit allows. */
  function kick(delay: number) {
    if (!active || halted || kickTimer !== undefined) return
    const wait = Math.max(delay, lastPushAt === undefined ? 0 : lastPushAt + PUSH_INTERVAL_MS - now(), nextAllowedAt - now())
    kickTimer = sched.set(() => { kickTimer = undefined; void syncNow() }, Math.max(0, wait))
  }

  // ---------------------------------------------------------------- http

  async function api(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Reply> {
    let res: Response
    try {
      res = await doFetch(path, {
        method,
        credentials: 'same-origin',
        headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-TCT': '1' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
    } catch {
      throw new SyncError('network')
    }
    let json: Record<string, unknown> | null = null
    try { json = (await res.json()) as Record<string, unknown> } catch { /* no body */ }
    return { status: res.status, json }
  }

  /** Throws for every status that is not a success (413 and 409 epoch_changed are handled by the callers first). */
  function check(r: Reply) {
    if (r.status >= 200 && r.status < 300) return
    if (r.status === 401) throw new SyncError('auth', 401)
    if (r.status === 426) throw new SyncError('upgrade', 426)
    if (r.status === 429 || r.status >= 500) throw new SyncError('server', r.status)
    throw new SyncError('other', r.status, String(r.json?.error ?? r.status))
  }

  function epochOf(r: Reply): EpochChanged | null {
    return r.status === 409 && r.json?.error === 'epoch_changed' && typeof r.json.epoch === 'number' ? new EpochChanged(r.json.epoch) : null
  }

  // ---------------------------------------------------------------- one pass

  interface PassInfo { pulledPages: number; reviewsSent: number; rejected: number; firstSync: boolean }

  async function pull(alive: () => void): Promise<number> {
    const st = await readState(db)
    let since = st.cursor
    let epoch = st.epoch
    let pages = 0
    for (;;) {
      alive()
      const r = await api('GET', `/api/sync/pull?since=${since}&limit=${MAX_PULL_LIMIT}${epoch !== undefined ? `&epoch=${epoch}` : ''}`)
      const ec = epochOf(r)
      if (ec) throw ec
      check(r)
      const body = r.json as unknown as PullResponse
      const revs: Record<string, number> = {}
      let masteryChanged = false
      for (const p of body.pages ?? []) {
        alive()
        const kind = p.kind as PageKind
        const pageId = kind === 'reviews' ? pageIdOfPage(kind, p.data) : pageIdFromNumber(kind, p.page)
        if (pageId === undefined) continue
        const res = await applyServerPage(db, kind, pageId, p.data, prefs)
        revs[`${kind}:${p.page}`] = p.rev
        if (res.needsPush) tracker.add(dirtyKey(kind, pageId))
        if (kind === 'mastery' && res.written > 0) masteryChanged = true
        pages++
      }
      if (masteryChanged) notifyMasteryChanged()
      await updateState(db, (s) => { Object.assign(s.revs, revs); s.cursor = body.seq; s.epoch = body.epoch })
      since = body.seq
      epoch = body.epoch
      if (!body.more) break
    }
    return pages
  }

  async function push(force: boolean, alive: () => void, info: PassInfo): Promise<void> {
    const st0 = await readState(db)
    const deviceId = opts.getDeviceId()
    if (st0.reviewsChunk.deviceId !== deviceId) {
      await updateState(db, (s) => { s.reviewsChunk.deviceId = deviceId; s.reviewsChunk.nextN = 0 })
      st0.reviewsChunk = { ...st0.reviewsChunk, deviceId, nextN: 0 }
    }
    const snapshot = tracker.snapshot()
    const stamps = new Map(snapshot)
    const plan = await buildReviewChunks(db, deviceId, st0.reviewsChunk.lastPushedReviewId, st0.reviewsChunk.nextN)
    if (snapshot.length === 0 && plan.chunks.length === 0) {
      await advanceOverMarkedRows(plan.maxId)
      return
    }
    if (!force && lastPushAt !== undefined && now() - lastPushAt < PUSH_INTERVAL_MS) { kick(0); return }
    lastPushAt = now()

    const pages = await buildDirtyPages(db, snapshot.map(([k]) => k), prefs)
    // Dirty pages that no longer have rows have nothing to say.
    const built = new Set(pages.map((p) => p.key))
    tracker.clear(snapshot.filter(([k]) => !built.has(k)))
    const items: UploadPage[] = [...pages, ...plan.chunks]

    const accepted = new Set<string>()
    const failed = new Set<string>()
    let lastSeq = st0.cursor
    let contiguous = true

    const advanceReviews = async () => {
      let upTo = -1
      let nextN = -1
      let rows = 0
      for (const c of plan.chunks) {
        if (!accepted.has(c.key)) break
        upTo = c.upToId
        nextN = (c.data as { n: number }).n + 1
        rows += c.rows
      }
      if (upTo < 0) return
      await updateState(db, (s) => {
        if (upTo > s.reviewsChunk.lastPushedReviewId) { s.reviewsChunk.lastPushedReviewId = upTo; s.reviewsChunk.nextN = nextN }
      })
      info.reviewsSent = rows
    }

    const send = async (batch: UploadPage[]): Promise<void> => {
      alive()
      const st = await readState(db)
      const r = await api('POST', '/api/sync/push', {
        deviceId, epoch: st.epoch, schema: SYNC_SCHEMA,
        pages: batch.map((p) => ({ kind: p.kind, page: p.page, baseRev: st.revs[`${p.kind}:${p.page}`] ?? 0, data: p.data })),
      })
      const ec = epochOf(r)
      if (ec) throw ec
      if (r.status === 413) {
        if (batch.length > 1) {
          const mid = Math.ceil(batch.length / 2)
          await send(batch.slice(0, mid))
          await send(batch.slice(mid))
        } else {
          failed.add(batch[0]!.key)
          info.rejected++
        }
        return
      }
      check(r)
      const body = r.json as unknown as PushResponse
      if (typeof body.seq === 'number') {
        if (contiguous && body.seq <= lastSeq + 1) lastSeq = Math.max(lastSeq, body.seq)
        else contiguous = false
      }
      const revs: Record<string, number> = {}
      const clear: [string, number][] = []
      let masteryChanged = false
      for (let i = 0; i < batch.length; i++) {
        const p = batch[i]!
        const res = body.pages?.[i]
        if (!res || res.status !== 'ok') {
          failed.add(p.key)
          info.rejected++
          continue
        }
        revs[`${p.kind}:${p.page}`] = res.rev
        accepted.add(p.key)
        const stamp = stamps.get(p.key)
        if (stamp !== undefined) clear.push([p.key, stamp])
        if (res.data !== undefined) {
          const ap = await applyServerPage(db, p.kind, p.pageId, res.data, prefs)
          if (p.kind === 'mastery' && ap.written > 0) masteryChanged = true
        }
      }
      if (masteryChanged) notifyMasteryChanged()
      tracker.clear(clear)
      await updateState(db, (s) => { Object.assign(s.revs, revs) })
      await advanceReviews()
    }

    let batch: UploadPage[] = []
    let bytes = 0
    const batches: UploadPage[][] = []
    for (const it of items) {
      const size = jsonBytes(it.data) + 64
      if (batch.length > 0 && (batch.length >= MAX_PUSH_PAGES || bytes + size > MAX_PUSH_BYTES - BODY_MARGIN)) { batches.push(batch); batch = []; bytes = 0 }
      batch.push(it)
      bytes += size
    }
    if (batch.length) batches.push(batch)
    for (const b of batches) await send(b)

    if (contiguous && lastSeq > st0.cursor) await updateState(db, (s) => { if (s.cursor === st0.cursor) s.cursor = lastSeq })
    await tracker.flush()
  }

  /** The unsent range holds only rows that came from the account: nothing to upload, move the counter on. */
  async function advanceOverMarkedRows(maxId: number) {
    if (maxId <= 0) return
    await updateState(db, (s) => { if (maxId > s.reviewsChunk.lastPushedReviewId) s.reviewsChunk.lastPushedReviewId = maxId })
  }

  async function adoptEpoch(epoch: number) {
    await updateState(db, (s) => { s.epoch = epoch; s.cursor = 0; s.revs = {} }, { create: true })
    await markAllDirtyRows(db, prefs)
    lastPushAt = undefined
    status.set({ epochChanged: true })
  }

  async function pass(force: boolean, myGen: number): Promise<void> {
    const alive = () => { if (myGen !== gen) throw new Stopped() }
    if (!opts.isSignedIn()) { status.replace(OFF_STATUS); return }
    if (halted) return
    if (!force && now() < nextAllowedAt) return
    status.set({ state: 'syncing', message: undefined })
    try {
      if (!(await readStateRow(db))) {
        await updateState(db, () => undefined, { create: true })
        await markAllDirtyRows(db, prefs)
      }
      if (!loaded) { await tracker.load(); loaded = true }
      const first = (await readState(db)).epoch === undefined
      const info: PassInfo = { pulledPages: 0, reviewsSent: 0, rejected: 0, firstSync: first }
      for (let attempt = 0; ; attempt++) {
        try {
          info.pulledPages += await pull(alive)
          await push(force, alive, info)
          break
        } catch (e) {
          if (e instanceof EpochChanged && attempt < 2) { await adoptEpoch(e.epoch); continue }
          throw e
        }
      }
      alive()
      failures = 0
      nextAllowedAt = 0
      const at = now()
      await updateState(db, (s) => { s.lastSyncedAt = at; delete s.lastError })
      const patch: Partial<ReturnType<StatusStore['get']>> = { state: 'idle', lastSyncedAt: at, message: undefined, rejected: info.rejected || undefined }
      if (info.rejected) patch.message = `${info.rejected} ${info.rejected === 1 ? 'page' : 'pages'} could not be synced yet`
      if (info.firstSync && info.reviewsSent > 0) {
        const n = info.reviewsSent.toLocaleString('en-US')
        patch.summary = info.pulledPages > 0
          ? tr(`Combined ${n} reviews from this device with your account`, `已把這台裝置的 ${n} 次複習合併到你的帳號`)
          : tr(`Uploaded ${n} reviews from this device to your account`, `已把這台裝置的 ${n} 次複習上傳到你的帳號`)
      }
      status.set(patch)
    } catch (e) {
      if (e instanceof Stopped) return
      await fail(e)
    }
    await refreshPending()
  }

  async function fail(e: unknown) {
    const err = e instanceof SyncError ? e : new SyncError('other', 0, e instanceof Error ? e.message : 'unknown')
    try { await updateState(db, (s) => { s.lastError = err.kind }) } catch { /* ignore */ }
    if (err.kind === 'auth') { halted = true; active = false; detach(); status.set({ state: 'signed-out-needed', message: undefined }); return }
    if (err.kind === 'upgrade') { halted = true; active = false; detach(); status.set({ state: 'update-needed', message: undefined }); return }
    failures++
    const delay = backoffDelay(failures)
    nextAllowedAt = now() + delay
    status.set({ state: err.kind === 'network' ? 'offline' : err.kind === 'server' ? 'paused' : 'error', message: undefined })
    if (retryTimer !== undefined) sched.clear(retryTimer)
    if (active) retryTimer = sched.set(() => { retryTimer = undefined; void syncNow() }, delay)
  }

  // ---------------------------------------------------------------- public

  function syncNow(o: { force?: boolean } = {}): Promise<void> {
    // A call that arrives mid-pass may have been made after data changed on the server, so the pass in flight can't be assumed to cover it:
    // run once more afterwards. A forced call ("Sync now") reruns forced, not after the 30 s push limit.
    if (running) { rerun = true; if (o.force) rerunForce = true; return running }
    const myGen = gen
    running = pass(!!o.force, myGen).catch(() => undefined).finally(() => {
      running = null
      if (rerun) {
        const force = rerunForce
        rerun = false; rerunForce = false
        if (force && active && !halted) void syncNow({ force: true })
        else kick(0)
      }
    })
    return running
  }

  return {
    status,
    start() {
      if (active) return running ?? Promise.resolve()
      active = true
      halted = false
      failures = 0
      nextAllowedAt = 0
      loaded = false
      gen++
      if (!opts.isSignedIn()) { status.replace(OFF_STATUS); return Promise.resolve() }
      unsubs.push(env.addListener('visibilitychange', () => { if (env.isVisible()) void syncNow() }))
      unsubs.push(env.addListener('online', () => { failures = 0; nextAllowedAt = 0; void syncNow({ force: true }) }))
      unsubs.push(tracker.subscribe(() => { Dexie.ignoreTransaction(() => { void refreshPending() }) }))
      schedulePeriodic()
      return syncNow({ force: true })
    },
    stop() {
      active = false
      gen++
      detach()
      status.replace(OFF_STATUS)
    },
    syncNow,
    async markAllDirty() {
      await markAllDirtyRows(db, prefs)
      await refreshPending()
    },
    notifyActivity() { kick(ACTIVITY_DELAY_MS) },
    acknowledge() { status.set({ epochChanged: undefined, summary: undefined }) },
  }
}
