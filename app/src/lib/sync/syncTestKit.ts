// Test helpers for the sync engine (imported by tests only): a fake server speaking the real pull/push protocol with
// the real shared merge and validation, simulated devices (one Dexie database each) and a manual clock.
import Dexie from 'dexie'
import { MAX_PULL_LIMIT, MAX_PUSH_BYTES, MAX_PUSH_PAGES, SYNC_SCHEMA } from '@shared/constants'
import { canon } from '@shared/merge/util'
import { mergePage } from '@shared/merge'
import { jsonBytes, pageIdFromNumber, pageIdOfPage, pageNumber } from '@shared/pages'
import type { PageKind, PullResponse, PushResponse, PushResult, SyncPage } from '@shared/types'
import { PAGE_KINDS } from '@shared/types'
import { validatePage } from '@shared/validate'
import type { SyncPrefs } from '@shared/merge'
import { applyMerged, localPrefs, stampChanges, type PrefsInput } from '../prefs'
import type { PrefsStore } from './prefsStore'
import { createSyncEngine, type Scheduler, type SyncEngine, type SyncEnv } from './engine'
import { createStatusStore, type StatusStore } from './status'
import type { AppDb } from './state'

export const T0 = Date.UTC(2026, 10, 1, 9, 0, 0)

// ---------------------------------------------------------------- clock

export class FakeClock {
  t = T0
  private timers: { id: number; at: number; fn: () => void }[] = []
  private next = 1
  now = () => this.t
  scheduler: Scheduler = {
    set: (fn, ms) => { const id = this.next++; this.timers.push({ id, at: this.t + ms, fn }); return id },
    clear: (h) => { this.timers = this.timers.filter((x) => x.id !== h) },
  }
  /** Moves time forward, firing the timers that fall due (in order). */
  advance(ms: number) {
    const end = this.t + ms
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at)
      const first = this.timers[0]
      if (!first || first.at > end) break
      this.timers.shift()
      this.t = Math.max(this.t, first.at)
      first.fn()
    }
    this.t = end
  }
  get pending(): number[] { return this.timers.map((x) => x.at - this.t).sort((a, b) => a - b) }
}

export class FakeEnv implements SyncEnv {
  visible = true
  private listeners = new Map<string, Set<() => void>>()
  addListener(type: 'visibilitychange' | 'online', fn: () => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(fn)
    return () => { this.listeners.get(type)!.delete(fn) }
  }
  isVisible() { return this.visible }
  fire(type: 'visibilitychange' | 'online') { this.listeners.get(type)?.forEach((f) => f()) }
  count(type: string) { return this.listeners.get(type)?.size ?? 0 }
}

// ---------------------------------------------------------------- server

export type Fault = number | 'network'

interface StoredPage { kind: PageKind; page: number; rev: number; seq: number; data: unknown }

export class FakeServer {
  epoch = 1
  seq = 0
  pages = new Map<string, StoredPage>()
  /** Queued faults per endpoint; each request consumes one (a number is an HTTP status, 'network' throws). */
  faults: { pull: Fault[]; push: Fault[] } = { pull: [], push: [] }
  /** Push bodies seen: page counts and byte sizes. */
  pushLog: { pages: number; bytes: number; kinds: string[] }[] = []
  pullCount = 0
  /** When set, a push with more pages than this gets 413. */
  maxPagesBefore413: number | undefined
  private clock: FakeClock
  constructor(clock: FakeClock) { this.clock = clock }

  private res(status: number, body: unknown) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input), 'http://sync.test')
    const method = init?.method ?? 'GET'
    if (url.pathname === '/api/sync/pull' && method === 'GET') {
      this.pullCount++
      const f = this.faults.pull.shift()
      if (f === 'network') throw new TypeError('Failed to fetch')
      if (f !== undefined) return this.res(f, { error: 'x' })
      return this.pull(url)
    }
    if (url.pathname === '/api/sync/push' && method === 'POST') {
      if ((init?.headers as Record<string, string> | undefined)?.['X-TCT'] !== '1') return this.res(403, { error: 'forbidden' })
      const f = this.faults.push.shift()
      if (f === 'network') throw new TypeError('Failed to fetch')
      if (f !== undefined) return this.res(f, { error: 'x' })
      return this.push(String(init?.body ?? ''))
    }
    return this.res(404, { error: 'not_found' })
  }

  private pull(url: URL): Response {
    const since = Number(url.searchParams.get('since') ?? 0)
    const limit = Math.min(Number(url.searchParams.get('limit') ?? MAX_PULL_LIMIT), MAX_PULL_LIMIT)
    if (url.searchParams.has('epoch') && Number(url.searchParams.get('epoch')) !== this.epoch) return this.res(409, { error: 'epoch_changed', epoch: this.epoch })
    const rows = [...this.pages.values()].filter((p) => p.seq > since).sort((a, b) => a.seq - b.seq || (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) || a.page - b.page).slice(0, limit + MAX_PULL_LIMIT)
    let take = Math.min(rows.length, limit)
    if (rows.length > take && rows[take]!.seq === rows[take - 1]!.seq) {
      const boundary = rows[take - 1]!.seq
      while (take > 0 && rows[take - 1]!.seq === boundary) take--
      if (take === 0) while (take < rows.length && rows[take]!.seq === boundary) take++
    }
    const more = rows.length > take
    const pages: SyncPage[] = rows.slice(0, take).map((r) => ({ kind: r.kind, page: r.page, rev: r.rev, seq: r.seq, data: structuredClone(r.data) }))
    const body: PullResponse = { pages, seq: more ? pages[pages.length - 1]!.seq! : this.seq, more, epoch: this.epoch }
    return this.res(200, body)
  }

  private push(text: string): Response {
    const bytes = new TextEncoder().encode(text).length
    const body = JSON.parse(text) as { epoch: number; schema: number; pages: { kind: PageKind; page: number; baseRev: number; data: unknown }[] }
    this.pushLog.push({ pages: body.pages.length, bytes, kinds: body.pages.map((p) => p.kind) })
    if (bytes > MAX_PUSH_BYTES || body.pages.length > MAX_PUSH_PAGES) return this.res(413, { error: 'too_large' })
    if (this.maxPagesBefore413 !== undefined && body.pages.length > this.maxPagesBefore413) return this.res(413, { error: 'too_large' })
    if (body.schema < SYNC_SCHEMA) return this.res(426, { error: 'upgrade_required' })
    if (body.epoch !== this.epoch) return this.res(409, { error: 'epoch_changed', epoch: this.epoch })
    const results: PushResult[] = []
    const writes: StoredPage[] = []
    const seen = new Set<string>()
    for (const p of body.pages) {
      const key = `${p.kind}/${p.page}`
      const pageId = p.kind === 'reviews' ? pageIdOfPage(p.kind, p.data) : pageIdFromNumber(p.kind, p.page)
      if (!(PAGE_KINDS as readonly string[]).includes(p.kind) || pageId === undefined || pageNumber(p.kind, pageId) !== p.page || seen.has(key)) {
        results.push({ kind: p.kind, page: p.page, status: 'rejected', rev: p.baseRev, errors: ['bad page'] })
        continue
      }
      seen.add(key)
      const v = validatePage(p.kind, p.data, { now: this.clock.t, pageId })
      if (!v.ok) { results.push({ kind: p.kind, page: p.page, status: 'rejected', rev: p.baseRev, errors: v.errors }); continue }
      const row = this.pages.get(key)
      const merged = mergePage(p.kind, row?.data ?? null, v.data)
      const differs = canon(merged) !== canon(v.data)
      if (row && canon(row.data) === canon(merged)) {
        results.push({ kind: p.kind, page: p.page, status: 'ok', rev: row.rev, ...(differs ? { data: merged } : {}) })
        continue
      }
      const rev = (row?.rev ?? 0) + 1
      writes.push({ kind: p.kind, page: p.page, rev, seq: 0, data: merged })
      results.push({ kind: p.kind, page: p.page, status: 'ok', rev, ...(differs ? { data: merged } : {}) })
    }
    if (writes.length) {
      this.seq++
      for (const w of writes) this.pages.set(`${w.kind}/${w.page}`, { ...w, seq: this.seq })
    }
    const out: PushResponse = { pages: results, seq: this.seq, epoch: this.epoch }
    return this.res(200, out)
  }

  /** What POST /api/sync/reset does. */
  reset() {
    this.pages.clear()
    this.epoch++
  }

  stored(kind: PageKind): StoredPage[] { return [...this.pages.values()].filter((p) => p.kind === kind) }
}

// ---------------------------------------------------------------- devices

export const STORES = {
  cards: 'id, wordId, skill, due, state, introduced',
  reviews: '++id, cardId, reviewedAt',
  days: 'date',
  lessons: 'lessonId, completedAt',
  lessonRuns: 'lessonId, savedAt',
  mastery: 'key, kind, level',
  syncState: 'key',
}

let counter = 0

/** A device's synced preferences held in memory (the app keeps them in Settings), with the same stamping rules. */
export class MemoryPrefs implements PrefsStore {
  s: PrefsInput = { activeLessons: ['1-1'], dailyGoal: null, weeklyXpGoal: null, newPerDay: 10, sessionSize: 30, writeInLessons: true }
  private subs = new Set<() => void>()
  private clock: FakeClock
  constructor(clock: FakeClock) { this.clock = clock }
  get(): SyncPrefs | undefined {
    return localPrefs(this.s, { activeLessons: ['1-1'], values: { dailyGoal: null, weeklyXpGoal: null, newPerDay: 10, sessionSize: 30, writeInLessons: true } })
  }
  apply(merged: SyncPrefs | undefined) { this.s = { ...this.s, ...applyMerged(this.s, merged) } }
  subscribe(fn: () => void) { this.subs.add(fn); return () => { this.subs.delete(fn) } }
  /** What the learner does: change the ticks or a synced setting (stamped with the clock). */
  update(patch: Partial<PrefsInput>) {
    const next = { ...this.s, ...patch }
    const st = stampChanges(this.s, next, this.clock.t)
    if (st) next.syncPrefs = st
    this.s = next
    if (st) this.subs.forEach((f) => f())
  }
}

export interface Device {
  name: string
  prefs: MemoryPrefs
  db: AppDb
  engine: SyncEngine
  status: StatusStore
  env: FakeEnv
}

export async function makeDevice(server: FakeServer, clock: FakeClock, name = `dev${++counter}-${Math.random().toString(36).slice(2, 7)}`): Promise<Device> {
  const db = new Dexie(name) as unknown as AppDb
  ;(db as unknown as Dexie).version(1).stores(STORES)
  await (db as unknown as Dexie).open()
  const status = createStatusStore()
  const env = new FakeEnv()
  const prefs = new MemoryPrefs(clock)
  const engine = createSyncEngine({
    db, isSignedIn: () => true, getDeviceId: () => name, fetchImpl: server.fetch as typeof fetch,
    now: clock.now, schedule: clock.scheduler, env, status, prefs,
  })
  return { name, prefs, db, engine, status, env }
}

// ---------------------------------------------------------------- data

export const card = (wordId: string, skill: string, over: Record<string, unknown> = {}) => ({
  id: `${wordId}:${skill}`, wordId, skill, introduced: '2026-10-01', due: new Date(T0 + 86_400_000),
  stability: 3, difficulty: 5, elapsed_days: 0, scheduled_days: 3, learning_steps: 0, reps: 2, lapses: 0, state: 2,
  last_review: new Date(T0 - 3600_000), ...over,
})

export const review = (cardId: string, tMs: number, rating = 3) => ({ cardId, rating, stateBefore: 2, reviewedAt: new Date(tMs), durationMs: 1500 })

export const day = (date: string, answers: Record<string, number> = { flashcards: 5 }) => ({ date, answers, finished: [] as string[] })

export const mastery = (key: string, level: number, over: Record<string, unknown> = {}) => ({
  key, kind: key.startsWith('w:') ? 'word' : 'char', level, lastGainDay: '2026-10-05', passDays: [] as string[], updatedAt: T0, ...over,
})

export const lesson = (lessonId: string, over: Record<string, unknown> = {}) => ({
  lessonId, completedAt: new Date(T0 - 1000), runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 20, missed: {}, ...over,
})

/** Everything a device holds, in a comparable form. */
export async function snapshot(d: Device) {
  const { cardToWire, dayToWire, lessonToWire, masteryToWire } = await import('@shared/convert')
  const cards = Object.fromEntries((await d.db.cards.toArray()).map((c) => [c.id, canon(cardToWire(c as never))]))
  const days = Object.fromEntries((await d.db.days.toArray()).map((x) => [x.date, canon(dayToWire(x as never))]))
  const lessons = Object.fromEntries((await d.db.lessons.toArray()).map((x) => [x.lessonId, canon(lessonToWire(x as never))]))
  const mast = Object.fromEntries((await d.db.mastery.toArray()).map((x) => [x.key, canon(masteryToWire(x as never))]))
  const reviews = (await d.db.reviews.toArray()).map((r) => `${r.cardId}|${+r.reviewedAt}|${r.rating}`).sort()
  return { cards, days, lessons, mastery: mast, reviews: [...new Set(reviews)] }
}

export { jsonBytes }
