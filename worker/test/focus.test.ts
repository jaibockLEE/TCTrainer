import { describe, expect, it, vi } from 'vitest'
import { effectiveFocus, focusStartWeek, parseFocusBody, pruneLessonWeeks, purgeFocusData, saveFocus, upcomingFocus, type FocusRow } from '../board/focus'
import { sqliteDb } from './sqliteDb'

vi.mock('cloudflare:workers', () => ({ DurableObject: class {} }))

const row = (week: string, enabled: boolean, lessons: string[]): FocusRow => ({ group_id: 'g', week, enabled: enabled ? 1 : 0, lessons: JSON.stringify(lessons) })

describe('effectiveFocus: the setting in force for a week', () => {
  const rows = [row('2026-10-05', true, ['1-1', '1-2']), row('2026-10-26', true, ['2-3']), row('2026-11-16', false, ['2-3'])]
  it('is the latest row that applies from that week or before, whatever the row order', () => {
    for (const r of [rows, [...rows].reverse()]) {
      expect(effectiveFocus(r, '2026-10-05')).toEqual({ enabled: true, lessons: ['1-1', '1-2'], from: '2026-10-05' })
      expect(effectiveFocus(r, '2026-10-19')).toMatchObject({ lessons: ['1-1', '1-2'] })
      expect(effectiveFocus(r, '2026-10-26')).toMatchObject({ lessons: ['2-3'], from: '2026-10-26' })
      expect(effectiveFocus(r, '2026-11-09')).toMatchObject({ lessons: ['2-3'] }) // "until changed"
    }
  })
  it('keeps last week correct after a later edit', () => {
    expect(effectiveFocus(rows, '2026-11-09').enabled).toBe(true)
    expect(effectiveFocus(rows, '2026-11-16').enabled).toBe(false)
    expect(effectiveFocus(rows, '2026-11-23').enabled).toBe(false)
  })
  it('is off before anything was set, and for damaged rows', () => {
    expect(effectiveFocus(rows, '2026-09-28')).toEqual({ enabled: false, lessons: [], from: null })
    expect(effectiveFocus([], '2026-10-26').enabled).toBe(false)
    expect(effectiveFocus([{ ...row('2026-10-26', true, []), lessons: 'not json' }], '2026-10-26').enabled).toBe(false)
    expect(effectiveFocus([row('2026-10-26', true, [])], '2026-10-26').enabled).toBe(false) // on, but no chapters
  })
  it('finds a change saved for next week', () => {
    const r = [row('2026-10-26', true, ['2-3']), row('2026-11-02', true, ['2-4'])]
    expect(upcomingFocus(r, '2026-10-26')).toEqual({ enabled: true, lessons: ['2-4'], from: '2026-11-02' })
    expect(effectiveFocus(r, '2026-10-26').lessons).toEqual(['2-3'])
    expect(upcomingFocus(r, '2026-11-02')).toBeNull()
  })
})

describe('parseFocusBody', () => {
  it('accepts a good setting and normalises the list', () => {
    expect(parseFocusBody({ enabled: true, lessons: ['2-3', '1-2', '2-3'] })).toEqual({ ok: true, enabled: true, lessons: ['1-2', '2-3'], from: 'now' })
    expect(parseFocusBody({ enabled: true, lessons: ['2-3'], from: 'next' })).toMatchObject({ from: 'next' })
  })
  it('refuses an enabled focus with no, too many or malformed chapters', () => {
    expect(parseFocusBody({ enabled: true, lessons: [] }).ok).toBe(false)
    expect(parseFocusBody({ enabled: true }).ok).toBe(false)
    expect(parseFocusBody({ enabled: true, lessons: ['1-1', '1-2', '1-3', '1-4', '1-5', '1-6'] }).ok).toBe(false)
    expect(parseFocusBody({ enabled: true, lessons: ['bogus'] }).ok).toBe(false)
    expect(parseFocusBody({ enabled: true, lessons: 'x' }).ok).toBe(false)
  })
  it('allows exactly five chapters', () => {
    expect(parseFocusBody({ enabled: true, lessons: ['1-1', '1-2', '1-3', '1-4', '1-5'] }).ok).toBe(true)
  })
  it('refuses a missing or non-boolean enabled and an unknown start', () => {
    expect(parseFocusBody({ lessons: ['1-1'] }).ok).toBe(false)
    expect(parseFocusBody({ enabled: 'yes', lessons: ['1-1'] }).ok).toBe(false)
    expect(parseFocusBody({ enabled: true, lessons: ['1-1'], from: '2026-11-02' }).ok).toBe(false)
  })
  it('switching off keeps a valid list and ignores a bad one', () => {
    expect(parseFocusBody({ enabled: false, lessons: ['2-3'] })).toMatchObject({ ok: true, enabled: false, lessons: ['2-3'] })
    expect(parseFocusBody({ enabled: false, lessons: ['junk'] })).toMatchObject({ ok: true, enabled: false, lessons: [] })
    expect(parseFocusBody({ enabled: false })).toMatchObject({ ok: true, lessons: [] })
  })
  it('start weeks: this Monday or the next', () => {
    expect(focusStartWeek('2026-10-26', 'now')).toBe('2026-10-26')
    expect(focusStartWeek('2026-10-26', 'next')).toBe('2026-11-02')
    expect(focusStartWeek('2026-12-28', 'next')).toBe('2027-01-04')
  })
})

describe('saveFocus', () => {
  async function setup() {
    const db = sqliteDb()
    await db.prepare("INSERT INTO users (id, email, created) VALUES ('u1', 'u1@x.test', 0)").run()
    await db.prepare("INSERT INTO groups (id, name, code_hash, owner_id, created) VALUES ('g', 'G', 'h', 'u1', 0)").run()
    const all = async () => (await db.prepare('SELECT week, enabled, lessons FROM group_focus WHERE group_id = ? ORDER BY week').bind('g').all()).results
    return { db, all }
  }
  it('replaces a change saved for the same Monday and keeps other weeks', async () => {
    const { db, all } = await setup()
    await saveFocus(db, 'g', '2026-10-26', true, ['2-3'], '2026-10-26', 1)
    await saveFocus(db, 'g', '2026-10-26', true, ['2-4'], '2026-10-26', 2)
    await saveFocus(db, 'g', '2026-11-02', false, [], '2026-10-26', 3)
    expect(await all()).toEqual([
      { week: '2026-10-26', enabled: 1, lessons: '["2-4"]' },
      { week: '2026-11-02', enabled: 0, lessons: '[]' },
    ])
  })
  it('prunes superseded history older than 12 weeks but keeps the row still in force at the cutoff', async () => {
    const { db, all } = await setup()
    const cur = '2026-10-26' // cutoff = 12 weeks earlier = 2026-08-03
    for (const w of ['2026-05-04', '2026-06-01', '2026-07-06', '2026-09-07']) await saveFocus(db, 'g', w, true, ['1-1'], w, 1)
    await saveFocus(db, 'g', cur, true, ['2-3'], cur, 2)
    expect((await all()).map((r) => r.week)).toEqual(['2026-07-06', '2026-09-07', '2026-10-26']) // 07-06 is in force at the cutoff
  })
  it('is removed together with its group', async () => {
    const { db, all } = await setup()
    await saveFocus(db, 'g', '2026-10-26', true, ['2-3'], '2026-10-26', 1)
    await db.prepare('DELETE FROM groups WHERE id = ?').bind('g').run()
    expect(await all()).toEqual([])
  })
})

describe('retention and account deletion', () => {
  async function setup() {
    const db = sqliteDb()
    for (const id of ['u1', 'u2']) await db.prepare('INSERT INTO users (id, email, created) VALUES (?, ?, 0)').bind(id, id + '@x.test').run()
    await db.prepare("INSERT INTO groups (id, name, code_hash, owner_id, created) VALUES ('g', 'G', 'h', 'u1', 0)").run()
    await saveFocus(db, 'g', '2026-10-26', true, ['2-3'], '2026-10-26', 1)
    await db.prepare("INSERT INTO user_lesson_weeks (user_id, week, lesson_id, xp, updated) VALUES ('u1', '2026-10-26', '2-3', 5, 100), ('u2', '2026-10-26', '2-3', 7, 5000)").run()
    const n = async (t: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).first<{ n: number }>())!.n
    return { db, n }
  }
  it('purgeFocusData removes one user and the focus of the groups they own, nobody else', async () => {
    const { db, n } = await setup()
    await purgeFocusData(db, 'u2')
    expect(await n('user_lesson_weeks')).toBe(1)
    expect(await n('group_focus')).toBe(1)
    await purgeFocusData(db, 'u1')
    expect(await n('user_lesson_weeks')).toBe(0)
    expect(await n('group_focus')).toBe(0)
  })
  it('pruneLessonWeeks drops rows not updated since the cutoff, like weekly scores', async () => {
    const { db, n } = await setup()
    await pruneLessonWeeks(db, 1000)
    expect(await n('user_lesson_weeks')).toBe(1)
  })
  it('both are harmless when the tables do not exist yet', async () => {
    const db = sqliteDb()
    await db.prepare('DROP TABLE user_lesson_weeks').run()
    await db.prepare('DROP TABLE group_focus').run()
    await expect(purgeFocusData(db, 'u1')).resolves.toBeUndefined()
    await expect(pruneLessonWeeks(db, 1)).resolves.toBeUndefined()
  })
})
