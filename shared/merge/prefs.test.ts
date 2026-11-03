import { describe, expect, it } from 'vitest'
import { validatePage } from '../validate'
import { mergeLessons, mergePrefs, type SyncPrefs } from './index'
import { seeded } from './gen'

const T = Date.UTC(2026, 5, 1)
const NOW = T + 1e9
const sel = (on: boolean, at: number) => ({ on, at })

function gen(r: () => number): SyncPrefs {
  const p: SyncPrefs = {}
  const ids = ['1-1', '1-2', '1-3', '2-1', '2-2']
  const sels: SyncPrefs['sel'] = {}
  for (const id of ids) if (r() < 0.6) sels[id] = sel(r() < 0.5, r() < 0.2 ? 0 : T + Math.floor(r() * 4))
  if (Object.keys(sels).length) p.sel = sels
  if (r() < 0.6) p.vals = { dailyGoal: { v: r() < 0.3 ? null : Math.floor(r() * 3) * 10, at: T + Math.floor(r() * 3) }, writeInLessons: { v: r() < 0.5, at: T + Math.floor(r() * 3) } }
  return p
}

describe('prefs merge', () => {
  it('is commutative, associative and idempotent (seeded)', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const r = seeded(seed * 31)
      const a = gen(r), b = gen(r), c = gen(r)
      const snap = JSON.stringify([a, b, c])
      const ab = mergePrefs(a, b)
      expect(mergePrefs(b, a), `commutative ${seed}`).toEqual(ab)
      expect(mergePrefs(mergePrefs(a, b), c), `associative ${seed}`).toEqual(mergePrefs(a, mergePrefs(b, c)))
      expect(mergePrefs(ab, ab), `idempotent ${seed}`).toEqual(ab)
      expect(mergePrefs(ab, a), `absorbs ${seed}`).toEqual(ab)
      expect(JSON.stringify([a, b, c])).toBe(snap)
    }
  })

  it('two devices ticking different lessons both keep their ticks, in any order', () => {
    const phone = { sel: { '1-1': sel(true, T + 1) } }
    const desktop = { sel: { '1-2': sel(true, T + 2) } }
    const laptop = { sel: { '2-1': sel(true, T + 3) } }
    const all = mergePrefs(mergePrefs(phone, desktop), laptop)
    expect(Object.keys(all.sel!)).toEqual(['1-1', '1-2', '2-1'])
    expect(mergePrefs(laptop, mergePrefs(desktop, phone))).toEqual(all)
    expect(mergePrefs(mergePrefs(laptop, phone), desktop)).toEqual(all)
  })

  it('last writer wins per lesson; a tie keeps the tick; a real stamp beats a legacy (at 0) tick', () => {
    expect(mergePrefs({ sel: { '1-1': sel(true, T + 1) } }, { sel: { '1-1': sel(false, T + 2) } }).sel!['1-1']).toEqual(sel(false, T + 2))
    expect(mergePrefs({ sel: { '1-1': sel(false, T + 2) } }, { sel: { '1-1': sel(true, T + 1) } }).sel!['1-1']).toEqual(sel(false, T + 2))
    expect(mergePrefs({ sel: { '1-1': sel(false, T) } }, { sel: { '1-1': sel(true, T) } }).sel!['1-1']).toEqual(sel(true, T))
    expect(mergePrefs({ sel: { '1-1': sel(true, 0) } }, { sel: { '1-1': sel(false, T) } }).sel!['1-1']).toEqual(sel(false, T))
  })

  it('values are last-writer-wins per key with a deterministic tie', () => {
    const a = { vals: { dailyGoal: { v: 20, at: T + 1 } } }
    const b = { vals: { dailyGoal: { v: 30, at: T + 2 } } }
    expect(mergePrefs(a, b).vals!.dailyGoal!.v).toBe(30)
    const t1 = { vals: { dailyGoal: { v: 20, at: T } } }
    const t2 = { vals: { dailyGoal: { v: 30, at: T } } }
    expect(mergePrefs(t1, t2)).toEqual(mergePrefs(t2, t1))
  })

  it('drops malformed entries and keeps nothing for junk', () => {
    expect(mergePrefs({ sel: { 'x': sel(true, T), '1-1': { on: 'yes', at: T }, '1-2': sel(true, -5) } }, 7)).toEqual({})
  })
})

describe('lessons page with prefs', () => {
  const page = (prefs?: SyncPrefs) => ({ schema: 1, lessons: {}, ...(prefs ? { prefs } : {}) })

  it('is unchanged without prefs, and merges prefs when present', () => {
    expect(mergeLessons(page(), page())).toEqual({ schema: 1, lessons: {} })
    const m = mergeLessons(page({ sel: { '1-1': sel(true, T) } }), page({ sel: { '1-2': sel(true, T) } }))
    expect(Object.keys(m.prefs!.sel!)).toEqual(['1-1', '1-2'])
    expect(mergeLessons(page({ sel: { '1-1': sel(true, T) } }), page())).toEqual(page({ sel: { '1-1': sel(true, T) } }))
  })

  it('validates and bounds prefs', () => {
    const ok = (p: unknown) => validatePage('lessons', { schema: 1, lessons: {}, prefs: p }, { now: NOW }).ok
    expect(ok({ sel: { '1-1': sel(true, T), '2-3': sel(false, 0) }, vals: { dailyGoal: { v: null, at: T }, writeInLessons: { v: true, at: T } } })).toBe(true)
    expect(ok({ sel: { 'abc': sel(true, T) } })).toBe(false)
    expect(ok({ sel: { '1-1': { on: 1, at: T } } })).toBe(false)
    expect(ok({ sel: { '1-1': sel(true, NOW + 1e9) } })).toBe(false)
    expect(ok({ vals: { dailyGoal: { v: 'x', at: T } } })).toBe(false)
    expect(ok({ vals: { 'bad key': { v: 1, at: T } } })).toBe(false)
    const many: Record<string, unknown> = {}
    for (let b = 1; b <= 30; b++) for (let l = 1; l <= 30; l++) many[`${b}-${l}`] = sel(true, T)
    expect(ok({ sel: many })).toBe(false)
  })
})
