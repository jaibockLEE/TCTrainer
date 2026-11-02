import { describe, expect, it } from 'vitest'
import { analyzeSamples } from './analyze'
import { cleanPitch, normalizeGain, trackPitch, type Frame } from './pitch'
import { segmentSyllables, segmentSyllablesLegacy, type Segment } from './segment'
import { CLEAN, degrade, render, rng, type Conditions, type Initial, type SynthSyllable } from './testSignals'

type Tone = 1 | 2 | 3 | 4 | 5
const INITIALS: Initial[] = ['none', 'nasal', 'fric', 'stop', 'stop', 'fric', 'nasal']

interface Case { name: string; group: 'word' | 'sentence'; n: number; samples: Float32Array; truth: [number, number][]; weights: number[] }

/** A random utterance of `n` syllables. `phrase` puts a pause every few syllables; `weak` adds quiet, short, neutral-tone ones. */
function makeCase(seed: number, n: number, name: string, cond: Conditions, opts: { phrase?: boolean; weak?: boolean } = {}): Case {
  const r = rng(seed * 7919 + n)
  const syls: SynthSyllable[] = []
  for (let i = 0; i < n; i++) {
    const neutral = opts.weak && i > 0 && i < n - 1 && r() < 0.2
    const initial = INITIALS[Math.floor(r() * INITIALS.length)]
    const phraseBreak = opts.phrase && i > 0 && i % 4 === 0
    syls.push({
      tone: neutral ? 5 : ((1 + Math.floor(r() * 4)) as Tone),
      initial,
      ms: neutral ? 110 + r() * 40 : 170 + r() * 110,
      amp: opts.weak && r() < 0.25 ? 0.18 + r() * 0.1 : 0.55 + r() * 0.4,
      pauseMs: phraseBreak ? 180 + r() * 150 : initial === 'fric' || initial === 'stop' ? 10 : 0,
    })
  }
  const clip = degrade(render(syls, 190 + r() * 60, r), cond, r)
  return { name, group: n <= 3 ? 'word' : 'sentence', n, samples: clip.samples, truth: clip.truth, weights: syls.map((s) => (s.tone === 5 ? 0.6 : 1)) }
}

const QUIET: Conditions = { ...CLEAN, snr: 20, gain: 0.03 }
const CONDITIONS: [string, Conditions, { phrase?: boolean; weak?: boolean }][] = [
  ['clean', CLEAN, {}],
  ['noisy 15 dB', { ...CLEAN, snr: 15 }, {}],
  ['muffled', { ...CLEAN, snr: 25, tilt: 0.8 }, {}],
  ['quiet phone mic', QUIET, {}],
  ['breath before', { ...CLEAN, snr: 25, breath: true }, {}],
  ['phrase pauses', { ...CLEAN, snr: 25 }, { phrase: true }],
  ['quiet and neutral syllables', { ...CLEAN, snr: 25 }, { weak: true }],
]
const LENGTHS = [1, 2, 3, 8, 12, 16]
const SEEDS = [1, 2, 3, 4, 5]

const cases: Case[] = []
for (const [name, cond, opts] of CONDITIONS) for (const n of LENGTHS) for (const seed of SEEDS) cases.push(makeCase(seed, n, name, cond, opts))

const frameCache = new WeakMap<Case, Frame[]>()
const framesOf = (c: Case): Frame[] => {
  let f = frameCache.get(c)
  if (!f) { f = cleanPitch(trackPitch(normalizeGain(c.samples))); frameCache.set(c, f) }
  return f
}

/** Time of each internal cut: midway between one syllable's last frame and the next one's first. */
function cuts(frames: Frame[], segs: Segment[]): number[] {
  return segs.slice(0, -1).map((s, k) => (frames[s[1] - 1].t + frames[segs[k + 1][0]].t) / 2)
}

interface Score { boundaries: number; absErrMs: number[]; right: number; cases: number; ok: number }

function evaluate(pick: Case[], segmenter: (f: Frame[], w: number[]) => Segment[] | null): Score {
  const score: Score = { boundaries: 0, absErrMs: [], right: 0, cases: 0, ok: 0 }
  for (const c of pick) {
    const frames = framesOf(c)
    const segs = segmenter(frames, c.weights)
    score.cases++
    if (!segs || segs.length !== c.n) continue
    const truthCuts = c.truth.slice(0, -1).map(([, end], k) => (end + c.truth[k + 1][0]) / 2)
    const errs = cuts(frames, segs).map((t, k) => Math.abs(t - truthCuts[k]) * 1000)
    // Every detected syllable should sit on its own true syllable (centre inside it).
    const aligned = segs.every(([a, b], k) => {
      const mid = (frames[a].t + frames[b - 1].t) / 2
      return mid >= c.truth[k][0] - 0.03 && mid <= c.truth[k][1] + 0.03
    })
    score.boundaries += errs.length
    score.absErrMs.push(...errs)
    score.right += errs.filter((e) => e <= 60).length
    if (aligned && errs.every((e) => e <= 60)) score.ok++
  }
  return score
}

const mean = (v: number[]) => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0)
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0 }

describe('syllable segmentation on synthetic speech with known boundaries', () => {
  const groups: Record<string, Case[]> = {
    'single words (1-3 syllables)': cases.filter((c) => c.group === 'word'),
    'sentences (8-16 syllables)': cases.filter((c) => c.group === 'sentence'),
  }
  const results = Object.fromEntries(Object.entries(groups).map(([name, pick]) => [name, {
    before: evaluate(pick, segmentSyllablesLegacy), after: evaluate(pick, segmentSyllables),
  }]))

  it('prints before and after (informational)', () => {
    const rows: string[] = []
    for (const [name, { before, after }] of Object.entries(results)) {
      for (const [label, s] of [['before', before], ['after ', after]] as const) {
        rows.push(`${name} ${label}: ${s.cases} clips, mean boundary error ${mean(s.absErrMs).toFixed(0)} ms, median ${median(s.absErrMs).toFixed(0)} ms, ` +
          `${((100 * s.right) / Math.max(1, s.boundaries)).toFixed(0)}% of boundaries within 60 ms, ${((100 * s.ok) / s.cases).toFixed(0)}% of clips fully right`)
      }
    }
    console.log('\n' + rows.join('\n'))
    // Per condition, sentences only.
    for (const [name] of CONDITIONS) {
      const pick = groups['sentences (8-16 syllables)'].filter((c) => c.name === name)
      const b = evaluate(pick, segmentSyllablesLegacy), a = evaluate(pick, segmentSyllables)
      console.log(`  ${name.padEnd(30)} mean error ${mean(b.absErrMs).toFixed(0)} -> ${mean(a.absErrMs).toFixed(0)} ms, clips right ${b.ok}/${b.cases} -> ${a.ok}/${a.cases}`)
    }
    expect(rows.length).toBe(4)
  })

  it('is clearly better on sentence-length clips', () => {
    const { before, after } = results['sentences (8-16 syllables)']
    expect(mean(after.absErrMs)).toBeLessThan(0.3 * mean(before.absErrMs))
    expect(after.ok / after.cases).toBeGreaterThan(before.ok / before.cases + 0.3)
    expect(after.right / after.boundaries).toBeGreaterThan(0.9)
  })

  it('is not worse on single words', () => {
    const { before, after } = results['single words (1-3 syllables)']
    expect(mean(after.absErrMs)).toBeLessThanOrEqual(mean(before.absErrMs) + 5)
    expect(after.ok / after.cases).toBeGreaterThanOrEqual(before.ok / before.cases - 0.02)
  })

  it('always returns exactly one segment per expected syllable, in order', () => {
    for (const c of cases) {
      const segs = segmentSyllables(framesOf(c), c.weights)
      expect(segs).not.toBeNull()
      expect(segs!).toHaveLength(c.n)
      segs!.forEach(([a, b], k) => {
        expect(b).toBeGreaterThan(a)
        if (k) expect(a).toBeGreaterThanOrEqual(segs![k - 1][1])
      })
    }
  })

  it('falls back to the free-form detector for silence and noise', () => {
    expect(segmentSyllables(cleanPitch(trackPitch(new Float32Array(16000))), [1, 1, 1])).toBeNull()
    const r = rng(3)
    const noise = Float32Array.from({ length: 24000 }, () => (r() - 0.5) * 0.02)
    const out = segmentSyllables(cleanPitch(trackPitch(noise)), [1, 1, 1])
    expect(out === null || out.length === 3).toBe(true)
  })

  it('still reads tones from a quiet sentence (low phone microphone level)', () => {
    const c = makeCase(11, 8, 'quiet', QUIET)
    const r = analyzeSamples(c.samples, 'ba ba ba ba ba ba ba ba', { expectedOverride: c.weights.map(() => ({ text: 'ba', tone: 1 as Tone })) })
    expect(r).not.toBeNull()
    expect(r!.syllables).toHaveLength(8)
  })
})
