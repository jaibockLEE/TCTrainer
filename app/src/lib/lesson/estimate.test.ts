import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { WORDS } from '../vocab'
import { estimateSteps } from './estimate'
import { buildPlan } from './generate'
import { mulberry32 } from './rng'
import type { LessonFile } from './types'

const dir = resolve(__dirname, '../../../public/lessons')
const lessons = readdirSync(dir).filter((f) => /^\d+-\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as LessonFile)
const TEACH = ['intro-vocab', 'intro-text', 'intro-grammar', 'dialogue', 'write-word']

/** The inputs the index build uses (scripts/build-lessons.mjs). */
const inputs = (l: LessonFile) => ({
  words: WORDS.filter((w) => w.book === l.book && w.lesson === l.lesson),
  lines: l.dialogues.reduce((n, d) => n + d.lines.length, 0),
  authored: l.steps?.length ?? 0,
  cap: l.generate?.maxExercises,
})

describe('estimateSteps', () => {
  it('is one drill per distinct word plus the other questions, capped', () => {
    const w = (hanzi: string, english: string) => ({ hanzi, english })
    expect(estimateSteps({ words: [w('好', 'good'), w('好', 'good'), w('大', 'big')], lines: 0 })).toBe(2 + 2 * 3 + 4)
    expect(estimateSteps({ words: Array.from({ length: 30 }, (_, i) => w(String(i), 'x')), lines: 20 })).toBe(30 + 36)
    expect(estimateSteps({ words: [w('a', 'b')], lines: 5, cap: 10 })).toBe(1 + 10)
  })

  it('is within 15% of the real first-run plan for every shipped lesson', () => {
    expect(lessons.length).toBeGreaterThan(0)
    for (const l of lessons) {
      const plan = buildPlan(l, { words: WORDS, rng: mulberry32(1), speakAvailable: true })
      const actual = plan.filter((s) => !TEACH.includes(s.type)).length
      const est = estimateSteps(inputs(l))
      expect(Math.abs(est - actual) / actual, `${l.id}: estimate ${est}, plan ${actual}`).toBeLessThanOrEqual(0.15)
    }
  }, 60_000)
})
