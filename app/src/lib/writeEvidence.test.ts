import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { evidenceFromAttempt, recordStandaloneCharEvidence } from './writeEvidence'

describe('evidenceFromAttempt', () => {
  it('qualifies with at most two mistakes and no demo', () => {
    expect(evidenceFromAttempt({ mistakes: 0, demo: false })).toEqual({ qualified: true, assisted: false })
    expect(evidenceFromAttempt({ mistakes: 2, demo: false })).toEqual({ qualified: true, assisted: false })
    expect(evidenceFromAttempt({ mistakes: 3, demo: false })).toEqual({ qualified: false, assisted: false })
  })
  it('never qualifies after the demo', () => {
    expect(evidenceFromAttempt({ mistakes: 0, demo: true })).toEqual({ qualified: false, assisted: true })
  })
})

describe('recordStandaloneCharEvidence', () => {
  beforeEach(async () => { await db.mastery.clear() })
  const day = new Date(2026, 5, 10, 10)

  it('writes a char mastery row', async () => {
    const r = await recordStandaloneCharEvidence('你', { mistakes: 1, demo: false }, day)
    expect(r?.level).toBe(2)
    expect((await db.mastery.get('c:你'))?.kind).toBe('char')
  })
  it('a demo only reaches level 1', async () => {
    const r = await recordStandaloneCharEvidence('好', { mistakes: 6, demo: true }, day)
    expect(r?.level).toBe(1)
  })
  it('does not double count a second qualified write the same day', async () => {
    await recordStandaloneCharEvidence('我', { mistakes: 0, demo: false }, day)
    const again = await recordStandaloneCharEvidence('我', { mistakes: 0, demo: false }, new Date(2026, 5, 10, 18))
    expect(again?.passDays).toHaveLength(1)
    expect(again?.level).toBe(2)
  })
})
