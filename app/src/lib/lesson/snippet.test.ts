import { describe, expect, it } from 'vitest'
import { comprehensionSnippet, isWhoSaid } from './snippet'
import type { Dialogue, LessonFile } from './types'

const dialogue = (n: number, id = 'd1'): Dialogue => ({
  id,
  speakers: { a: { name: { zh: '甲', pinyin: 'jiǎ', en: 'A' }, side: 'left' }, b: { name: { zh: '乙', pinyin: 'yǐ', en: 'B' }, side: 'right' } },
  lines: Array.from({ length: n }, (_, i) => ({ id: `${id}-${i + 1}`, speaker: i % 2 ? 'b' : 'a', hanzi: `句${i + 1}`, pinyin: 'jù', english: `line ${i + 1}` })),
})
const lesson = (...ds: Dialogue[]): Pick<LessonFile, 'dialogues'> => ({ dialogues: ds })
const ids = (s: ReturnType<typeof comprehensionSnippet>) => s?.lines.map((l) => l.line.id)
const step = (lineRefs?: string[], id = 'comprehension:q1', dialogueId = 'd1') => ({ id, dialogueId, lineRefs })

describe('comprehensionSnippet', () => {
  it('shows the asked line with the line before it and after it, marked', () => {
    const s = comprehensionSnippet(lesson(dialogue(8)), step(['d1-4']))!
    expect(ids(s)).toEqual(['d1-3', 'd1-4', 'd1-5'])
    expect(s.lines.map((l) => l.asked)).toEqual([false, true, false])
    expect(s.lines.every((l) => !l.hideSpeaker && !l.gapBefore)).toBe(true)
    expect(s.whole).toBe(false)
    expect(s.all).toHaveLength(8)
    expect(s.all.filter((l) => l.asked).map((l) => l.line.id)).toEqual(['d1-4'])
  })
  it('the first line gets the lines after it as context', () => {
    expect(ids(comprehensionSnippet(lesson(dialogue(8)), step(['d1-1'])))).toEqual(['d1-1', 'd1-2'])
  })
  it('two adjacent asked lines keep the line before them (never more than 3 lines)', () => {
    expect(ids(comprehensionSnippet(lesson(dialogue(8)), step(['d1-6', 'd1-5'])))).toEqual(['d1-4', 'd1-5', 'd1-6'])
  })
  it('two distant asked lines are both shown, with a gap marker between them', () => {
    const s = comprehensionSnippet(lesson(dialogue(10)), step(['d1-2', 'd1-8']))!
    expect(ids(s)).toEqual(['d1-1', 'd1-2', 'd1-8'])
    expect(s.lines.map((l) => l.gapBefore)).toEqual([false, false, true])
  })
  it('a short dialogue is shown whole (no "show the whole dialogue")', () => {
    const s = comprehensionSnippet(lesson(dialogue(2)), step(['d1-2']))!
    expect(ids(s)).toEqual(['d1-1', 'd1-2'])
    expect(s.whole).toBe(true)
  })
  it('finds the step\'s own dialogue among several', () => {
    expect(ids(comprehensionSnippet(lesson(dialogue(4), dialogue(4, 'd2')), step(['d2-3'], 'comprehension:x', 'd2')))).toEqual(['d2-2', 'd2-3', 'd2-4'])
  })
  it('without usable lineRefs it shows the start of the dialogue', () => {
    expect(ids(comprehensionSnippet(lesson(dialogue(8)), step(undefined)))).toEqual(['d1-1', 'd1-2', 'd1-3'])
    expect(ids(comprehensionSnippet(lesson(dialogue(8)), step(['nope'])))).toEqual(['d1-1', 'd1-2', 'd1-3'])
  })
  it('is null for a missing or empty dialogue', () => {
    expect(comprehensionSnippet(lesson(dialogue(3)), step(['d1-1'], 'c', 'd9'))).toBeNull()
    expect(comprehensionSnippet(lesson(dialogue(0)), step([]))).toBeNull()
  })
  it('respects a smaller max, keeping the asked lines first', () => {
    expect(ids(comprehensionSnippet(lesson(dialogue(8)), step(['d1-4', 'd1-5']), false, 2))).toEqual(['d1-4', 'd1-5'])
  })
})

describe('"Who said …?"', () => {
  const who = (line: string) => step([line], `comprehension:who-${line}`)
  it('is recognised by its generated id (also a repeated copy)', () => {
    expect(isWhoSaid({ id: 'comprehension:who-d1-3' })).toBe(true)
    expect(isWhoSaid({ id: 'comprehension:who-d1-3~2' })).toBe(true)
    expect(isWhoSaid({ id: 'comprehension:q1' })).toBe(false)
  })
  it('hides the speaker of the asked line only, and only until graded', () => {
    const s = comprehensionSnippet(lesson(dialogue(8)), who('d1-4'))!
    expect(s.whoSaid).toBe(true)
    expect(ids(s)).toEqual(['d1-3', 'd1-4', 'd1-5'])
    expect(s.lines.map((l) => l.hideSpeaker)).toEqual([false, true, false])
    expect(s.all.filter((l) => l.hideSpeaker).map((l) => l.line.id)).toEqual(['d1-4'])
    const graded = comprehensionSnippet(lesson(dialogue(8)), who('d1-4'), true)!
    expect(graded.lines.some((l) => l.hideSpeaker) || graded.all.some((l) => l.hideSpeaker)).toBe(false)
  })
  it('keeps neighbouring lines (with their speakers) at the ends of the dialogue', () => {
    expect(ids(comprehensionSnippet(lesson(dialogue(8)), who('d1-8')))).toEqual(['d1-7', 'd1-8'])
    expect(ids(comprehensionSnippet(lesson(dialogue(8)), who('d1-1')))).toEqual(['d1-1', 'd1-2'])
  })
})
