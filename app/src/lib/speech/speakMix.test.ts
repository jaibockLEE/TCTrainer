import { describe, expect, it } from 'vitest'
import { blankLayout } from './live'
import { hiddenSpeakCount, practiceSentenceMode, practiceWordMode, speakHash, speakVariants, type SentenceMode, type WordMode } from './speakMix'

const keys = Array.from({ length: 2000 }, (_, i) => `w${i}:speaking:${i % 7}`)

describe('the speaking mix (Practice -> Speaking, lessons)', () => {
  it('is deterministic: the same key always gives the same kind of question', () => {
    expect(speakHash('abc')).toBe(speakHash('abc'))
    expect(speakHash('abc')).not.toBe(speakHash('abd'))
    for (const k of keys.slice(0, 50)) {
      expect(practiceWordMode(k, { round: true })).toBe(practiceWordMode(k, { round: true }))
      expect(practiceSentenceMode(k)).toBe(practiceSentenceMode(k))
    }
  })

  it('word cards: roughly 40 % round, 30 % "Say this word out loud", 30 % "Repeat after me"', () => {
    const n: Record<WordMode, number> = { round: 0, say: 0, repeat: 0 }
    for (const k of keys) n[practiceWordMode(k, { round: true })]++
    expect(n.round / keys.length).toBeGreaterThan(0.33)
    expect(n.round / keys.length).toBeLessThan(0.47)
    expect(n.say / keys.length).toBeGreaterThan(0.24)
    expect(n.say / keys.length).toBeLessThan(0.36)
    expect(n.repeat / keys.length).toBeGreaterThan(0.24)
    expect(n.repeat / keys.length).toBeLessThan(0.36)
  })

  it('without speech recognition there is no round: its share goes to "say" and "repeat"; the others stay put', () => {
    const n: Record<WordMode, number> = { round: 0, say: 0, repeat: 0 }
    for (const k of keys) {
      const m = practiceWordMode(k, { round: false })
      n[m]++
      const withRound = practiceWordMode(k, { round: true })
      if (withRound !== 'round') expect(m).toBe(withRound)
    }
    expect(n.round).toBe(0)
    expect(n.say / keys.length).toBeGreaterThan(0.4)
    expect(n.repeat / keys.length).toBeGreaterThan(0.4)
  })

  it('sentences: a third each of Repeat after me, classic and Read aloud', () => {
    const n: Record<SentenceMode, number> = { repeat: 0, classic: 0, read: 0 }
    for (const k of keys) n[practiceSentenceMode(k)]++
    for (const m of ['repeat', 'classic', 'read'] as const) {
      expect(n[m] / keys.length, m).toBeGreaterThan(0.27)
      expect(n[m] / keys.length, m).toBeLessThan(0.4)
    }
  })

  it('lesson slots: classic first, Repeat after me last, Read aloud and a word between; every kind with 4+ slots', () => {
    expect(speakVariants(0)).toEqual([])
    expect(speakVariants(1)).toEqual(['classic'])
    expect(speakVariants(2)).toEqual(['classic', 'repeat'])
    expect(speakVariants(3)).toEqual(['classic', 'read', 'repeat'])
    expect(speakVariants(4)).toEqual(['classic', 'read', 'word', 'repeat'])
    expect(speakVariants(5)).toEqual(['classic', 'read', 'word', 'repeat', 'repeat'])
    expect(speakVariants(6)).toEqual(['classic', 'read', 'word', 'classic', 'repeat', 'repeat'])
    for (let n = 1; n <= 8; n++) {
      const v = speakVariants(n)
      expect(v).toHaveLength(n)
      expect(v[0]).toBe('classic')
      expect(v.filter((x) => x === 'repeat')).toHaveLength(hiddenSpeakCount(n))
      if (n >= 4) for (const k of ['classic', 'read', 'word', 'repeat'] as const) expect(v, `${n}`).toContain(k)
    }
  })

  it('a word\'s "Repeat after me": one blank per character', () => {
    expect(blankLayout('好看').filter((t) => t.kind === 'blank').map((t) => t.text)).toEqual(['好', '看'])
    expect(blankLayout('他')).toEqual([{ kind: 'blank', text: '他', chars: [0] }])
    expect(blankLayout('圖書館').filter((t) => t.kind === 'blank')).toHaveLength(3)
  })
})
