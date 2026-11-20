import { describe, expect, it } from 'vitest'
import { hanziOptions, meaningOptions } from './distractors'
import { STUDY_WORDS } from './vocab'

describe('hanziOptions (Review: "Which is the Chinese for this?")', () => {
  it('four different options, one of them the word, the others the same length when the books have enough', () => {
    for (const w of STUDY_WORDS.filter((_, i) => i % 97 === 0)) {
      const o = hanziOptions(w)
      expect(o).toHaveLength(4)
      expect(new Set(o).size).toBe(4)
      expect(o).toContain(w.hanzi)
      const len = [...w.hanzi].length
      if (len <= 3) expect(o.every((x) => [...x].length === len)).toBe(true)
    }
  })
  it('never offers a word with the same meaning as a wrong answer', () => {
    const w = STUDY_WORDS[10]
    const others = STUDY_WORDS.filter((x) => x.english === w.english && x.hanzi !== w.hanzi).map((x) => x.hanzi)
    for (let k = 0; k < 20; k++) expect(hanziOptions(w).some((x) => others.includes(x))).toBe(false)
  })
})

describe('meaningOptions', () => {
  it('four options including the meaning', () => {
    const w = STUDY_WORDS[0]
    const o = meaningOptions(w)
    expect(o).toHaveLength(4)
    expect(o).toContain(w.english)
  })
})
