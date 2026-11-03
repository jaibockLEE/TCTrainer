/**
 * Server-side bounds for synced pages (design B7). Pure; the Worker calls validatePage on every pushed page and the
 * client may call it before pushing. Unknown extra keys are allowed (and kept) but every value is bounded by the
 * page byte cap, a depth cap and a forbidden-key scan.
 */
import { jsonBytes, pageIdForCard, pageIdForMastery, pageNumber, SYNC_SKILLS, type PageOf } from './pages'
import type { PageKind } from './types'
import { MAX_LESSONS_PER_DAY, isLessonId } from './focus'
import { MAX_PREF_SEL, MAX_PREF_VALS } from './merge/prefs'

export const MIN_TIME_MS = Date.UTC(2024, 0, 1)
export const FUTURE_SLACK_MS = 5 * 60 * 1000
export const MAX_REVIEW_ROWS = 500
export const MAX_CARDS_PER_PAGE = 3000
export const MAX_MASTERY_PER_PAGE = 2000
export const MAX_LESSONS = 2000
export const MAX_DAYS_PER_PAGE = 31
/** One stored page, as JSON. D1 rows may hold 2 MB; leave generous headroom. */
export const MAX_PAGE_BYTES = 1024 * 1024
export const MAX_ID_LENGTH = 100
export const MAX_DEVICE_ID_LENGTH = 64
export const MAX_KEY_LENGTH = 64
export const MAX_COUNT = 1_000_000
export const MAX_ERRORS = 20
const MAX_DEPTH = 8

export type ValidateResult<K extends PageKind = PageKind> = { ok: true; data: PageOf[K] } | { ok: false; errors: string[] }

export interface ValidateOptions {
  /** Epoch ms "now" for the future bound (omitted: no upper time bound). */
  now?: number
  /** The page id the page is stored under; cards/mastery rows are checked to belong to it, days to match its month, reviews its device:n. */
  pageId?: string
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** First path of a prototype-pollution key (or an over-deep value) in `v`, if any. */
export function findForbiddenKey(v: unknown, path = '$', depth = 0): string | undefined {
  if (depth > MAX_DEPTH) return path + ' (too deep)'
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const r = findForbiddenKey(v[i], `${path}[${i}]`, depth + 1)
      if (r) return r
    }
  } else if (typeof v === 'object' && v !== null) {
    for (const k of Object.keys(v)) {
      if (FORBIDDEN_KEYS.has(k)) return `${path}.${k}`
      const r = findForbiddenKey((v as Record<string, unknown>)[k], `${path}.${k}`, depth + 1)
      if (r) return r
    }
  }
  return undefined
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

class Check {
  errors: string[] = []
  readonly now: number | undefined
  constructor(now: number | undefined) { this.now = now }
  bad(path: string, msg: string) { if (this.errors.length < MAX_ERRORS) this.errors.push(`${path}: ${msg}`) }
  get full() { return this.errors.length >= MAX_ERRORS }

  str(path: string, v: unknown, max: number, min = 1): v is string {
    if (typeof v !== 'string' || v.length < min || v.length > max) { this.bad(path, `string of ${min}..${max} characters expected`); return false }
    return true
  }
  int(path: string, v: unknown, min: number, max: number): v is number {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) { this.bad(path, `integer ${min}..${max} expected`); return false }
    return true
  }
  numr(path: string, v: unknown, min: number, max: number): v is number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) { this.bad(path, `number ${min}..${max} expected`); return false }
    return true
  }
  /** Epoch ms, not before 2024 and not more than 5 minutes after `now`. */
  time(path: string, v: unknown): v is number {
    const max = this.now === undefined ? 8.64e15 : this.now + FUTURE_SLACK_MS
    if (typeof v !== 'number' || !Number.isFinite(v) || v < MIN_TIME_MS || v > max) { this.bad(path, 'time out of range'); return false }
    return true
  }
  /** Any epoch ms (a due date may lie in the future), within sane limits. */
  anyTime(path: string, v: unknown): v is number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < MIN_TIME_MS || v > MIN_TIME_MS + 200 * 365 * 864e5) { this.bad(path, 'time out of range'); return false }
    return true
  }
  /** Local date YYYY-MM-DD, not before 2024 and (with `now`) not more than 2 days ahead of it (time zones). */
  day(path: string, v: unknown): v is string {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) { this.bad(path, 'YYYY-MM-DD expected'); return false }
    const t = Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10))
    if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== v || t < MIN_TIME_MS) { this.bad(path, 'date out of range'); return false }
    if (this.now !== undefined && t > this.now + 2 * 864e5) { this.bad(path, 'date in the future'); return false }
    return true
  }
}

function checkCards(c: Check, d: Obj, pageId?: string) {
  if (!isObj(d.cards)) return c.bad('cards', 'object expected')
  const keys = Object.keys(d.cards)
  if (keys.length > MAX_CARDS_PER_PAGE) return c.bad('cards', `more than ${MAX_CARDS_PER_PAGE} cards`)
  for (const id of keys) {
    if (c.full) return
    const p = `cards.${id.slice(0, 40)}`
    const card = (d.cards as Obj)[id]
    if (!isObj(card)) { c.bad(p, 'object expected'); continue }
    if (!c.str(p + '.id', card.id, MAX_ID_LENGTH) || !c.str(p + '.wordId', card.wordId, MAX_ID_LENGTH)) continue
    if (card.id !== id) c.bad(p + '.id', 'must equal its key')
    if (typeof card.skill !== 'string' || !(SYNC_SKILLS as readonly string[]).includes(card.skill)) c.bad(p + '.skill', 'unknown skill')
    else if (card.id !== `${card.wordId}:${card.skill}`) c.bad(p + '.id', 'must be wordId:skill')
    if (pageId !== undefined && pageIdForCard(card.wordId) !== pageId) c.bad(p, 'belongs to another page')
    c.day(p + '.introduced', card.introduced)
    c.anyTime(p + '.due', card.due)
    if (card.last_review !== undefined) c.time(p + '.last_review', card.last_review)
    c.int(p + '.state', card.state, 0, 3)
    c.int(p + '.reps', card.reps, 0, MAX_COUNT)
    c.int(p + '.lapses', card.lapses, 0, MAX_COUNT)
    c.int(p + '.learning_steps', card.learning_steps, 0, 100)
    c.numr(p + '.stability', card.stability, 0, 1e7)
    c.numr(p + '.difficulty', card.difficulty, 0, 1e4)
    c.numr(p + '.elapsed_days', card.elapsed_days, 0, 1e5)
    c.numr(p + '.scheduled_days', card.scheduled_days, 0, 1e5)
    for (const f of ['tries', 'struggle', 'guidedLeft'] as const) if (card[f] !== undefined) c.int(`${p}.${f}`, card[f], 0, MAX_COUNT)
    if (card.deviceId !== undefined) c.str(p + '.deviceId', card.deviceId, MAX_DEVICE_ID_LENGTH)
  }
}

function checkReviews(c: Check, d: Obj, pageId?: string) {
  c.str('deviceId', d.deviceId, MAX_DEVICE_ID_LENGTH)
  c.int('n', d.n, 0, 2 ** 31)
  if (pageId !== undefined && d.deviceId !== undefined && `${String(d.deviceId)}:${String(d.n)}` !== pageId) c.bad('deviceId', 'does not match the page id')
  if (!Array.isArray(d.rows)) return c.bad('rows', 'array expected')
  if (d.rows.length > MAX_REVIEW_ROWS) return c.bad('rows', `more than ${MAX_REVIEW_ROWS} rows`)
  for (let i = 0; i < d.rows.length; i++) {
    if (c.full) return
    const r: unknown = d.rows[i]
    const p = `rows[${i}]`
    if (!Array.isArray(r) || r.length !== 5) { c.bad(p, '[cardId, rating, stateBefore, tMs, durMs] expected'); continue }
    c.str(p + '.cardId', r[0], MAX_ID_LENGTH)
    c.int(p + '.rating', r[1], 1, 4)
    c.int(p + '.stateBefore', r[2], 0, 3)
    c.time(p + '.tMs', r[3])
    c.int(p + '.durMs', r[4], 0, 3_600_000)
  }
}

function checkDays(c: Check, d: Obj, pageId?: string) {
  if (typeof d.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(d.month)) c.bad('month', 'YYYY-MM expected')
  else if (pageId !== undefined && d.month !== pageId) c.bad('month', 'does not match the page id')
  if (!isObj(d.days)) return c.bad('days', 'object expected')
  const keys = Object.keys(d.days)
  if (keys.length > MAX_DAYS_PER_PAGE) return c.bad('days', `more than ${MAX_DAYS_PER_PAGE} days`)
  for (const date of keys) {
    if (c.full) return
    const p = `days.${date.slice(0, 12)}`
    const day = (d.days as Obj)[date]
    if (!isObj(day)) { c.bad(p, 'object expected'); continue }
    if (!c.day(p + '.date', day.date)) continue
    if (day.date !== date) c.bad(p + '.date', 'must equal its key')
    if (typeof d.month === 'string' && date.slice(0, 7) !== d.month) c.bad(p, 'not in this month')
    if (!isObj(day.answers)) c.bad(p + '.answers', 'object expected')
    else {
      const ks = Object.keys(day.answers)
      if (ks.length > 30) c.bad(p + '.answers', 'too many exercises')
      for (const k of ks.slice(0, 30)) { c.str(`${p}.answers key`, k, 40); c.int(`${p}.answers.${k.slice(0, 20)}`, day.answers[k], 0, MAX_COUNT) }
    }
    if (!Array.isArray(day.finished) || day.finished.length > 30) c.bad(p + '.finished', 'array of at most 30 expected')
    else for (const f of day.finished) c.str(p + '.finished item', f, 40)
    if (day.rule !== undefined) c.int(p + '.rule', day.rule, 0, 100)
    if (day.complete !== undefined && typeof day.complete !== 'boolean') c.bad(p + '.complete', 'boolean expected')
    if (day.xpBackfill !== undefined && typeof day.xpBackfill !== 'boolean') c.bad(p + '.xpBackfill', 'boolean expected')
    if (day.xp !== undefined) c.int(p + '.xp', day.xp, 0, MAX_COUNT)
    if (day.xpBy !== undefined) {
      if (!isObj(day.xpBy)) c.bad(p + '.xpBy', 'object expected')
      else {
        const ks = Object.keys(day.xpBy)
        if (ks.length > 10) c.bad(p + '.xpBy', 'too many sources')
        for (const k of ks.slice(0, 10)) { c.str(p + '.xpBy key', k, 20); c.int(`${p}.xpBy.${k.slice(0, 20)}`, day.xpBy[k], 0, MAX_COUNT) }
      }
    }
    if (day.xpByLesson !== undefined) {
      if (!isObj(day.xpByLesson)) c.bad(p + '.xpByLesson', 'object expected')
      else {
        const ks = Object.keys(day.xpByLesson)
        if (ks.length > MAX_LESSONS_PER_DAY) c.bad(p + '.xpByLesson', 'too many lessons')
        for (const k of ks.slice(0, MAX_LESSONS_PER_DAY)) {
          if (!isLessonId(k)) c.bad(p + '.xpByLesson key', 'lesson id expected')
          else c.int(`${p}.xpByLesson.${k}`, day.xpByLesson[k], 0, MAX_COUNT)
        }
      }
    }
    if (day.lessonMs !== undefined) c.int(p + '.lessonMs', day.lessonMs, 0, 86_400_000)
    if (day.lessonRuns !== undefined) c.int(p + '.lessonRuns', day.lessonRuns, 0, 10_000)
  }
}

function checkPrefs(c: Check, prefs: unknown) {
  if (!isObj(prefs)) return c.bad('prefs', 'object expected')
  /** 0 marks a pre-stamp value from an old device. */
  const at = (p: string, v: unknown) => { if (v !== 0) c.time(p, v) }
  if (prefs.sel !== undefined) {
    if (!isObj(prefs.sel)) c.bad('prefs.sel', 'object expected')
    else {
      const ks = Object.keys(prefs.sel)
      if (ks.length > MAX_PREF_SEL) return c.bad('prefs.sel', `more than ${MAX_PREF_SEL} lessons`)
      for (const k of ks) {
        if (c.full) return
        const e = prefs.sel[k]
        if (!isLessonId(k)) c.bad('prefs.sel key', 'lesson id expected')
        else if (!isObj(e) || typeof e.on !== 'boolean') c.bad(`prefs.sel.${k}`, '{ on, at } expected')
        else at(`prefs.sel.${k}.at`, e.at)
      }
    }
  }
  if (prefs.vals !== undefined) {
    if (!isObj(prefs.vals)) c.bad('prefs.vals', 'object expected')
    else {
      const ks = Object.keys(prefs.vals)
      if (ks.length > MAX_PREF_VALS) return c.bad('prefs.vals', `more than ${MAX_PREF_VALS} settings`)
      for (const k of ks) {
        if (c.full) return
        const e = prefs.vals[k]
        const v = isObj(e) ? e.v : undefined
        if (!/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(k)) c.bad('prefs.vals key', 'setting name expected')
        else if (!isObj(e) || !(v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e9))) c.bad(`prefs.vals.${k}`, '{ v, at } expected')
        else at(`prefs.vals.${k}.at`, e.at)
      }
    }
  }
}

function checkLessons(c: Check, d: Obj) {
  if (d.prefs !== undefined) checkPrefs(c, d.prefs)
  if (!isObj(d.lessons)) return c.bad('lessons', 'object expected')
  const keys = Object.keys(d.lessons)
  if (keys.length > MAX_LESSONS) return c.bad('lessons', `more than ${MAX_LESSONS} lessons`)
  for (const id of keys) {
    if (c.full) return
    const p = `lessons.${id.slice(0, 20)}`
    const l = (d.lessons as Obj)[id]
    if (!isObj(l)) { c.bad(p, 'object expected'); continue }
    if (c.str(p + '.lessonId', l.lessonId, MAX_ID_LENGTH) && l.lessonId !== id) c.bad(p + '.lessonId', 'must equal its key')
    c.time(p + '.completedAt', l.completedAt)
    c.int(p + '.runs', l.runs, 0, MAX_COUNT)
    c.numr(p + '.bestAccuracy', l.bestAccuracy, 0, 1)
    c.numr(p + '.lastAccuracy', l.lastAccuracy, 0, 1)
    c.int(p + '.xpTotal', l.xpTotal, 0, 100_000_000)
    if (l.runsToday !== undefined) {
      if (!isObj(l.runsToday)) c.bad(p + '.runsToday', 'object expected')
      else { c.day(p + '.runsToday.date', l.runsToday.date); c.int(p + '.runsToday.n', l.runsToday.n, 0, 10_000) }
    }
    if (!isObj(l.missed)) c.bad(p + '.missed', 'object expected')
    else {
      const ks = Object.keys(l.missed)
      if (ks.length > 500) c.bad(p + '.missed', 'too many entries')
      for (const k of ks.slice(0, 500)) { c.str(p + '.missed key', k, MAX_ID_LENGTH); c.int(`${p}.missed.${k.slice(0, 20)}`, l.missed[k], 0, 1000) }
    }
  }
}

function checkWriting(c: Check, p: string, w: unknown) {
  if (!isObj(w)) return c.bad(p, 'object expected')
  for (const f of ['guided', 'reliable', 'blind', 'blindOk', 'requiredReliable'] as const) c.int(`${p}.${f}`, w[f], 0, MAX_COUNT)
  if (w.reqOverride !== undefined) c.int(p + '.reqOverride', w.reqOverride, 0, MAX_COUNT)
  if (w.strokes !== undefined) c.int(p + '.strokes', w.strokes, 0, 100)
  if (!Array.isArray(w.attempts) || w.attempts.length > 8) c.bad(p + '.attempts', 'array of at most 8 expected')
  else {
    for (const a of w.attempts) {
      if (!isObj(a)) { c.bad(p + '.attempts', 'object expected'); break }
      c.int(p + '.attempts.m', a.m, 0, 1000)
      c.day(p + '.attempts.d', a.d)
      if (a.mode !== 'guided' && a.mode !== 'blind') c.bad(p + '.attempts.mode', "'guided' or 'blind' expected")
    }
  }
  if (!Array.isArray(w.blindDays) || w.blindDays.length > 30) c.bad(p + '.blindDays', 'array of at most 30 expected')
  else for (const d of w.blindDays) c.day(p + '.blindDays item', d)
}

function checkMastery(c: Check, d: Obj, pageId?: string) {
  if (!isObj(d.rows)) return c.bad('rows', 'object expected')
  const keys = Object.keys(d.rows)
  if (keys.length > MAX_MASTERY_PER_PAGE) return c.bad('rows', `more than ${MAX_MASTERY_PER_PAGE} rows`)
  for (const key of keys) {
    if (c.full) return
    const p = `rows.${key.slice(0, 20)}`
    const m = (d.rows as Obj)[key]
    if (!isObj(m)) { c.bad(p, 'object expected'); continue }
    if (!c.str(p + '.key', m.key, MAX_KEY_LENGTH, 3)) continue
    if (m.key !== key) c.bad(p + '.key', 'must equal its key')
    if (!/^[wc]:./.test(m.key)) { c.bad(p + '.key', "must start with 'w:' or 'c:'"); continue }
    const word = m.key[0] === 'w'
    if (m.kind !== (word ? 'word' : 'char')) c.bad(p + '.kind', 'does not match the key')
    if (pageId !== undefined && pageIdForMastery(m.key) !== pageId) c.bad(p, 'belongs to another page')
    c.int(p + '.level', m.level, 0, word ? 5 : 3)
    c.day(p + '.lastGainDay', m.lastGainDay)
    if (m.lastXpDay !== undefined) c.day(p + '.lastXpDay', m.lastXpDay)
    if (!Array.isArray(m.passDays) || m.passDays.length > 10) c.bad(p + '.passDays', 'array of at most 10 expected')
    else for (const day of m.passDays) c.day(p + '.passDays item', day)
    if (m.lastWritten !== undefined) c.time(p + '.lastWritten', m.lastWritten)
    c.numr(p + '.updatedAt', m.updatedAt, 0, 8.64e15)
    if (m.writing !== undefined) {
      if (word) c.bad(p + '.writing', 'only characters have a writing profile')
      else checkWriting(c, p + '.writing', m.writing)
    }
  }
}

/** Checks one page payload. On success `data` is the same object, typed. */
export function validatePage<K extends PageKind>(kind: K, data: unknown, opts: ValidateOptions = {}): ValidateResult<K> {
  const c = new Check(opts.now)
  if (!(['cards', 'reviews', 'days', 'lessons', 'mastery'] as string[]).includes(kind)) return { ok: false, errors: ['unknown page kind'] }
  if (!isObj(data)) return { ok: false, errors: ['page must be an object'] }
  const bad = findForbiddenKey(data)
  if (bad) return { ok: false, errors: [`forbidden key at ${bad}`] }
  if (jsonBytes(data) > MAX_PAGE_BYTES) return { ok: false, errors: [`page larger than ${MAX_PAGE_BYTES} bytes`] }
  c.int('schema', data.schema, 1, 1000)
  if (opts.pageId !== undefined && pageNumber(kind, opts.pageId) < 0) c.bad('pageId', 'not a page of this kind')
  switch (kind) {
    case 'cards': checkCards(c, data, opts.pageId); break
    case 'reviews': checkReviews(c, data, opts.pageId); break
    case 'days': checkDays(c, data, opts.pageId); break
    case 'lessons': checkLessons(c, data); break
    case 'mastery': checkMastery(c, data, opts.pageId); break
  }
  return c.errors.length ? { ok: false, errors: c.errors } : { ok: true, data: data as unknown as PageOf[K] }
}

/** Size helpers. */
export const pageBytes = jsonBytes
export function withinPushLimits(pages: unknown[], maxPages: number, maxBytes: number): boolean {
  return pages.length <= maxPages && jsonBytes(pages) <= maxBytes
}
