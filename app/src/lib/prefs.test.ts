import { describe, expect, it } from 'vitest'
import { mergePrefs } from '@shared/merge'
import { parseBackup } from './backup'
import { applyMerged, localPrefs, stampChanges, type PrefsInput } from './prefs'

const base: PrefsInput = { activeLessons: ['1-1'], dailyGoal: null, weeklyXpGoal: null, newPerDay: 10, sessionSize: 30, writeInLessons: true }
const D = { activeLessons: ['1-1'], values: { dailyGoal: null, weeklyXpGoal: null, newPerDay: 10, sessionSize: 30, writeInLessons: true } }
const T = Date.UTC(2026, 10, 1)

describe('local preferences', () => {
  it('an untouched install offers nothing', () => {
    expect(localPrefs(base, D)).toBeUndefined()
  })

  it('stamps ticks, unticks and synced settings; ignores device settings and no-ops', () => {
    expect(stampChanges(base, { ...base }, T)).toBeUndefined()
    const st = stampChanges(base, { ...base, activeLessons: ['1-2'], dailyGoal: 20 }, T)!
    expect(st.sel).toEqual({ '1-1': { on: false, at: T }, '1-2': { on: true, at: T } })
    expect(st.vals).toEqual({ dailyGoal: { v: 20, at: T } })
    // a later change right after a newer remote stamp still wins locally
    const again = stampChanges({ ...base, activeLessons: ['1-2'], syncPrefs: st }, { ...base, activeLessons: ['1-1'], syncPrefs: st }, T - 5000)!
    expect(again.sel!['1-1']!.at).toBe(T + 1)
    expect(again.sel!['1-2']).toEqual({ on: false, at: T + 1 })
  })

  it('offers pre-stamp ticks and non-default values at time 0', () => {
    const p = localPrefs({ ...base, activeLessons: ['2-1', '2-2'], dailyGoal: 15 }, D)!
    expect(p.sel).toEqual({ '2-1': { on: true, at: 0 }, '2-2': { on: true, at: 0 } })
    expect(p.vals).toEqual({ dailyGoal: { v: 15, at: 0 } })
  })

  it('applies a merge: ticks join, unticks leave, unknown settings and bad values are ignored', () => {
    const merged = mergePrefs(
      { sel: { '1-1': { on: false, at: T }, '1-3': { on: true, at: T } }, vals: { dailyGoal: { v: 30, at: T }, newPerDay: { v: -4, at: T }, voiceURI: { v: 1, at: T }, writeInLessons: { v: 'no', at: T } } },
      { sel: { '2-1': { on: true, at: T } } },
    )
    const patch = applyMerged({ ...base, activeLessons: ['1-1', '5-5'] }, merged)
    expect(patch.activeLessons).toEqual(['1-3', '2-1', '5-5'])
    expect(patch.dailyGoal).toBe(30)
    expect(patch).not.toHaveProperty('newPerDay')
    expect(patch).not.toHaveProperty('voiceURI')
    expect(patch).not.toHaveProperty('writeInLessons')
  })

  it('questions per session follows the learner, including All (0); bad values are ignored', () => {
    const st = stampChanges(base, { ...base, sessionSize: 0 }, T)!
    expect(st.vals).toEqual({ sessionSize: { v: 0, at: T } })
    expect(applyMerged(base, st).sessionSize).toBe(0)
    expect(applyMerged(base, { vals: { sessionSize: { v: 20, at: T } } }).sessionSize).toBe(20)
    expect(applyMerged(base, { vals: { sessionSize: { v: -3, at: T } } })).not.toHaveProperty('sessionSize')
    expect(applyMerged(base, { vals: { sessionSize: { v: 0.4, at: T } } })).not.toHaveProperty('sessionSize')
    expect(applyMerged(base, { vals: { sessionSize: { v: true, at: T } } })).not.toHaveProperty('sessionSize')
  })

  it('devices converge whatever the order of the exchanges', () => {
    // three devices each change something, then share through the account in different orders
    const a = stampChanges(base, { ...base, activeLessons: ['1-1', '1-2'] }, T + 1)!
    const b = stampChanges(base, { ...base, activeLessons: [] }, T + 2)!
    const c = stampChanges(base, { ...base, activeLessons: ['1-1', '3-1'], dailyGoal: 12 }, T + 3)!
    const forward = mergePrefs(mergePrefs(a, b), c)
    const backward = mergePrefs(c, mergePrefs(b, a))
    expect(forward).toEqual(backward)
    expect(applyMerged(base, forward).activeLessons).toEqual(['1-2', '3-1'])
  })
})

describe('old backups', () => {
  it('format 5 files without stamps (and with them) load; stamps are plain data in settings', () => {
    const old = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [], reviews: [], days: [], lessons: [], mastery: [], settings: { activeLessons: ['2-1'] } })))
    expect(old.backup.settings.activeLessons).toEqual(['2-1'])
    expect(old.backup.settings.syncPrefs).toBeUndefined()
    const withStamps = parseBackup(JSON.parse(JSON.stringify({ app: 'tc-trainer', format: 5, cards: [], reviews: [], days: [], lessons: [], mastery: [], settings: { activeLessons: ['2-1'], syncPrefs: { sel: { '2-1': { on: true, at: T } } } } })))
    expect(withStamps.backup.settings.syncPrefs?.sel?.['2-1']?.on).toBe(true)
  })
})

describe('the Settings store', () => {
  it('stamps a tick (auto-tick) and its undo, announces them to sync, and keeps device settings out', async () => {
    const { getSettings, getLocalPrefs, subscribePrefsChanged, updateSettings, applySyncedPrefs } = await import('./settings')
    let announced = 0
    const off = subscribePrefsChanged(() => { announced++ })
    updateSettings({ activeLessons: ['1-1', '1-2'] })
    expect(announced).toBe(1)
    expect(getLocalPrefs()!.sel!['1-2']!.on).toBe(true)
    updateSettings({ activeLessons: ['1-1'] }) // undo
    expect(getLocalPrefs()!.sel!['1-2']!.on).toBe(false)
    expect(announced).toBe(2)
    updateSettings({ reminderTime: '08:00', voiceURI: 'x' })
    expect(announced).toBe(2)
    expect(JSON.stringify(getLocalPrefs())).not.toMatch(/reminder|voice/)
    applySyncedPrefs({ sel: { '3-3': { on: true, at: Date.now() + 10 } } })
    expect(getSettings().activeLessons).toContain('3-3')
    expect(announced).toBe(2) // applying what the account said is not a local change
    off()
  })
})
