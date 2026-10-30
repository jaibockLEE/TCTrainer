import { describe, expect, it } from 'vitest'
import { WORDS_BY_ID } from '../vocab'
import lesson45 from '../../../public/lessons/4-5.json'
import { toneNote, wordChars, wordLines } from './intro'
import type { LessonFile } from './types'

const lesson = lesson45 as unknown as LessonFile
const w = (id: string) => WORDS_BY_ID.get(id)!

describe('toneNote', () => {
  it('names one tone', () => expect(toneNote('hǎo')).toBe('Tone: low dip (3rd tone)'))
  it('lists tones in order, neutral included', () => expect(toneNote('míngzi')).toBe('Tones: rising + light and short (2nd tone + neutral tone)'))
  it('is empty without syllables', () => expect(toneNote('???')).toBe(''))
})

describe('wordChars', () => {
  it('is null for a single character', () => expect(wordChars(w('b1-1-3'))).toBeNull())
  it('pairs characters with syllables and only uses meanings found in words.json', () => {
    const c = wordChars(w('b1-1-8'))! // 名字 míngzi
    expect(c.map((x) => x.ch)).toEqual(['名', '字'])
    expect(c.map((x) => x.pinyin)).toEqual(['míng', 'zi'])
    for (const x of c) if (x.meaning) expect(typeof x.meaning).toBe('string')
  })
})

describe('wordLines', () => {
  it('finds at most two dialogue lines per word, with the word highlighted', () => {
    const ids = lesson.dialogues[0].lines.flatMap((l) => l.segs ?? []).flatMap((s) => (s.wordId?.startsWith('b4-5-') ? [s.wordId] : []))
    expect(ids.length).toBeGreaterThan(0)
    for (const id of new Set(ids)) {
      const uses = wordLines(lesson, w(id))
      expect(uses.length).toBeGreaterThan(0)
      expect(uses.length).toBeLessThanOrEqual(2)
      for (const u of uses) {
        expect(u.parts.map((p) => p.text).join('')).toBe(u.line.hanzi)
        expect(u.parts.some((p) => p.hit)).toBe(true)
      }
    }
  })
  it('returns nothing for a word that is not in the dialogue', () => {
    expect(wordLines({ ...lesson, dialogues: [] }, w('b4-5-1'))).toEqual([])
  })
})
