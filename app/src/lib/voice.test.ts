import { describe, expect, it } from 'vitest'
import { END_SILENCE_MS, MAX_RECORDING_MS, NO_SPEECH_MS, VoiceActivity } from './voice'

/** Feeds loudness levels every 30 ms; returns the time and event when it stops. */
function run(level: (t: number) => number) {
  const vad = new VoiceActivity()
  for (let t = 0; t <= 20000; t += 30) {
    const e = vad.update(level(t), t)
    if (e === 'done' || e === 'no-speech') return { t, e }
  }
  return { t: Infinity, e: 'running' }
}
const quiet = 0.003, voice = 0.08

describe('automatic stop', () => {
  it('stops shortly after the speaker finishes', () => {
    const r = run((t) => (t > 400 && t < 1100 ? voice : quiet))
    expect(r.e).toBe('done')
    expect(r.t).toBeGreaterThanOrEqual(1100 + END_SILENCE_MS - 30)
    expect(r.t).toBeLessThan(1100 + END_SILENCE_MS + 100)
  })

  it('does not stop in the short gap inside a word (什麼, 謝謝)', () => {
    const r = run((t) => ((t > 300 && t < 600) || (t > 800 && t < 1100) ? voice : quiet))
    expect(r.e).toBe('done')
    expect(r.t).toBeGreaterThan(1100)
  })

  it('ignores a click and gives up when nobody speaks', () => {
    const r = run((t) => (t > 1000 && t < 1040 ? voice : quiet))
    expect(r.e).toBe('no-speech')
    expect(r.t).toBeGreaterThanOrEqual(NO_SPEECH_MS)
    expect(r.t).toBeLessThan(NO_SPEECH_MS + 30)
  })

  it('works in a noisy room', () => {
    const r = run((t) => (t > 500 && t < 1500 ? 0.12 : 0.02 + 0.005 * Math.sin(t)))
    expect(r.e).toBe('done')
    expect(r.t).toBeLessThan(1500 + END_SILENCE_MS + 100)
  })

  it('hears someone who starts speaking the moment recording begins', () => {
    const r = run((t) => (t < 700 ? voice : quiet))
    expect(r.e).toBe('done')
    expect(r.t).toBeLessThan(700 + END_SILENCE_MS + 100)
  })

  it('never records longer than the limit', () => {
    const r = run(() => voice)
    expect(r.e).toBe('done')
    expect(r.t).toBeGreaterThanOrEqual(MAX_RECORDING_MS)
    expect(r.t).toBeLessThan(MAX_RECORDING_MS + 30)
  })
})
