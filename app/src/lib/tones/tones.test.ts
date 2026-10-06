import { describe, expect, it } from 'vitest'
import { analyseSamples } from './analyze'
import { expectedSyllables, TEMPLATES } from './classify'
import { SAMPLE_RATE } from './pitch'

/** A synthetic voiced syllable: harmonics following a pitch path (Hz, evenly spaced points). */
function syllable(path: number[], seconds = 0.35): Float32Array {
  const n = Math.round(seconds * SAMPLE_RATE)
  const out = new Float32Array(n)
  let phase = 0
  for (let i = 0; i < n; i++) {
    const pos = (i / (n - 1)) * (path.length - 1)
    const k = Math.min(path.length - 2, Math.floor(pos))
    const hz = path[k] + (path[k + 1] - path[k]) * (pos - k)
    phase += (2 * Math.PI * hz) / SAMPLE_RATE
    const env = Math.min(1, i / 400, (n - i) / 400)
    out[i] = env * (0.5 * Math.sin(phase) + 0.25 * Math.sin(2 * phase) + 0.12 * Math.sin(3 * phase))
  }
  return out
}

function word(...parts: Float32Array[]): Float32Array {
  const gap = new Float32Array(Math.round(0.12 * SAMPLE_RATE))
  const pieces = [gap, ...parts.flatMap((p) => [p, gap])]
  const out = new Float32Array(pieces.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of pieces) { out.set(p, o); o += p.length }
  return out
}

// A voice with a mid pitch of 220 Hz saying each tone like the measured templates.
const st = (s: number) => 220 * 2 ** (s / 12)
const tone = (t: 1 | 2 | 3 | 4, pos: 'medial' | 'final' = 'final', variant = 0) => {
  const shape = TEMPLATES[t][pos][variant]
  return [shape[0], ...shape].map(st)
}
const T1 = tone(1), T2 = tone(2), T3 = tone(3), T4 = tone(4)
const ref = 12 * Math.log2(220 / 100)

describe('expected tones', () => {
  it('applies third-tone sandhi and skips bracketed alternatives', () => {
    expect(expectedSyllables('nǐ hǎo').map((s) => s.tone)).toEqual([2, 3])
    expect(expectedSyllables('hàn / hé').map((s) => s.tone)).toEqual([4])
    expect(expectedSyllables('nǎlǐ (nǎr)').map((s) => s.tone)).toEqual([2, 3])
    expect(expectedSyllables('xièxie').map((s) => s.tone)).toEqual([4, 5])
  })
})

describe('tone recognition on synthetic speech', () => {
  it.each([
    ['mā', T1, 1], ['má', T2, 2], ['mǎ', T3, 3], ['mà', T4, 4],
  ] as const)('recognises %s', (pinyin, path, tone) => {
    const r = analyseSamples(word(syllable([...path])), pinyin, { ref, shiftRange: 2 })!
    expect(r.syllables[0].heard).toBe(tone)
    expect(r.syllables[0].correct).toBe(true)
  })

  it('accepts both the dip-and-rise and the low-falling third tone at the end of a word', () => {
    for (const variant of [0, 1]) {
      const r = analyseSamples(word(syllable(tone(3, 'final', variant))), 'mǎ', { ref, shiftRange: 2 })!
      expect(r.syllables[0].correct).toBe(true)
    }
  })

  it('catches the wrong tone', () => {
    const r = analyseSamples(word(syllable(T4)), 'má', { ref, shiftRange: 2 })!
    expect(r.syllables[0].heard).toBe(4)
    expect(r.syllables[0].correct).toBe(false)
  })

  it('handles multi-syllable words, joined or separated', () => {
    const separate = analyseSamples(word(syllable(tone(4, 'medial')), syllable(T1)), 'diànshī', { ref, shiftRange: 2 })!
    expect(separate.syllables.map((s) => s.heard)).toEqual([4, 1])
    // Joined: no silence between the syllables (as with voiced initials like m, n, l).
    const joined = syllable([...tone(2, 'medial'), ...tone(4)], 0.7)
    const r = analyseSamples(word(joined), 'máfàn', { ref, shiftRange: 2 })!
    expect(r.syllables).toHaveLength(2)
  })

  it('works without a known voice by fitting the register', () => {
    const lowVoice = (path: number[]) => path.map((hz) => hz / 2)
    const r = analyseSamples(word(syllable(lowVoice(tone(4, 'medial'))), syllable(lowVoice(T2))), 'zàijián')!
    expect(r.syllables.map((s) => s.heard)).toEqual([4, 2])
  })

  it('returns null for silence', () => {
    expect(analyseSamples(new Float32Array(SAMPLE_RATE), 'mā')).toBeNull()
  })
})
