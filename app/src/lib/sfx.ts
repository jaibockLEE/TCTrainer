// Short synthesized sound effects (Web Audio; no asset files). Independent of the speech and
// clip players: stopAudio()/stop hooks never touch this context, and nothing here stops speech.
import { preparePlayback } from './audioSession'
import { onPageHide } from './pageLifecycle'
import { getSettings } from './settings'

export type Sfx = 'correct' | 'wrong' | 'complete' | 'heart-lost' | 'heart-break' | 'level-up'

interface Tone {
  /** Start offset in seconds. */
  at: number
  freq: number
  dur: number
  type: OscillatorType
  gain: number
  /** Optional glide target in Hz. */
  to?: number
  /** Optional amplitudes of partials 2, 3, 4... relative to the fundamental (soft bell/marimba colour). */
  harm?: number[]
}

const note = (
  at: number, freq: number, dur: number, gain = 0.2, type: OscillatorType = 'sine', harm?: number[], to?: number,
): Tone => ({ at, freq, dur, type, gain, to, harm })

// Warm, low-register sounds: fundamentals C4-G5, a little 2nd/3rd partial for a rounded bell/kalimba colour,
// soft attack and exponential decay (no click, no sustained beep), all run through a gentle low-pass.
const BELL = [0.3, 0.1]
export const SOUNDS: Record<Sfx, Tone[]> = {
  // Soft rising major third (C5 then E5), ~0.45 s.
  correct: [note(0, 523.25, 0.3, 0.2, 'sine', BELL), note(0.1, 659.25, 0.35, 0.2, 'sine', BELL)],
  // Gentle low "doo-dum": minor third down (Eb4 to C4), sine, ~0.45 s. No buzz, no dissonance.
  wrong: [note(0, 311.13, 0.2, 0.22, 'sine', [0.4, 0.15]), note(0.15, 261.63, 0.3, 0.22, 'sine', [0.4, 0.15])],
  // Warm ascending C major arpeggio (C4 E4 G4 C5 E5) with a faint shimmer on top, ~1.15 s.
  complete: [
    note(0, 261.63, 0.3, 0.2, 'sine', BELL), note(0.14, 329.63, 0.3, 0.2, 'sine', BELL),
    note(0.28, 392, 0.3, 0.2, 'sine', BELL), note(0.42, 523.25, 0.35, 0.2, 'sine', BELL),
    note(0.56, 659.25, 0.6, 0.18, 'sine', BELL), note(0.58, 783.99, 0.55, 0.04, 'sine'),
  ],
  // More celebratory rising phrase (G4 C5 E5 G5) landing on a C5+G5 dyad, quiet C6 sparkle, ~1.4 s.
  'level-up': [
    note(0, 392, 0.3, 0.2, 'sine', BELL), note(0.1, 523.25, 0.3, 0.2, 'sine', BELL),
    note(0.2, 659.25, 0.3, 0.2, 'sine', BELL), note(0.3, 783.99, 0.3, 0.2, 'sine', BELL),
    note(0.42, 523.25, 0.95, 0.15, 'sine', BELL), note(0.42, 783.99, 0.95, 0.1, 'sine', [0.2]),
    note(0.48, 1046.5, 0.8, 0.03, 'sine'),
  ],
  // Muted soft pluck/thud: a low tone sagging from A3 to D3, ~0.35 s. Replaces 'wrong' when a heart is lost.
  'heart-lost': [note(0, 220, 0.35, 0.25, 'sine', [0.5, 0.2], 146.83)],
  // A heart breaking: the same soft pluck, lower and a touch longer, over a muted tick (~0.5 s). Quiet like the rest.
  'heart-break': [note(0, 196, 0.5, 0.25, 'sine', [0.5, 0.2], 98), note(0.02, 392, 0.08, 0.06, 'sine')],
}

const ATTACK = 0.015
const FLOOR = 0.001
const LOWPASS_HZ = 3000
const MASTER_GAIN = 0.8 // about -2 dB: peaks land near -14 dBFS, well below the old beeps (-8 to -9 dBFS)

type Ctx = AudioContext
let ctx: Ctx | null = null
let failed = false

function ctor(): (new () => Ctx) | undefined {
  const g = globalThis as unknown as { AudioContext?: new () => Ctx; webkitAudioContext?: new () => Ctx }
  return g.AudioContext ?? g.webkitAudioContext
}

/** When making a context last threw (iOS refuses while interrupted, or with too many open): try again after a moment. */
let failedAt = -Infinity
const RETRY_MS = 3000

function context(): Ctx | null {
  if (ctx && (ctx.state as string) !== 'closed') return ctx
  ctx = null
  if (failed || Date.now() - failedAt < RETRY_MS) return null
  try {
    const C = ctor()
    if (!C) { failed = true; return null }
    ctx = new C()
    master = null
    waves.clear()
    return ctx
  } catch {
    failedAt = Date.now()
    return null
  }
}

/** Closes the context; the next sound (or tap) makes a fresh one. */
function dispose() {
  const c = ctx
  ctx = null
  master = null
  waves.clear()
  try { void c?.close().catch(() => {}) } catch { /* ignore */ }
}

function resume(c: Ctx) {
  try {
    // 'interrupted' is iOS Safari after a call or an app switch; it is not in older lib typings.
    const state = c.state as string
    if (state === 'suspended' || state === 'interrupted') c.resume()?.catch(() => {})
  } catch { /* ignore */ }
}

const GESTURES = ['pointerdown', 'touchend', 'keydown', 'click'] as const

/**
 * Creates and resumes the shared context on the first user gesture (iOS Safari requires it), and keeps listening: iOS
 * suspends or "interrupts" a running context later (lesson clips on an <audio> element, the microphone's session, a
 * call, an app switch), and only a gesture may resume it. The tap that answers a question then wakes the context before
 * its verdict sound is scheduled. Cheap: one state check per gesture.
 */
function unlockOnGesture() {
  const target = globalThis as unknown as Partial<EventTarget>
  if (typeof target.addEventListener !== 'function') return
  const handler = () => {
    const c = context()
    if (!c) {
      GESTURES.forEach((e) => target.removeEventListener?.(e, handler, true))
      return
    }
    if ((c.state as string) !== 'running') resume(c)
  }
  GESTURES.forEach((e) => target.addEventListener!(e, handler, true))
}

/** A sound asked for while the context was not running is dropped if it could only start this much later (a stale chime). */
const STALE_MS = 1500

unlockOnGesture()

// Release the context when the page goes away (iOS keeps the audio hardware open until it is closed).
if (typeof window !== 'undefined') window.addEventListener('pagehide', dispose)
// Going to the background (an app switch on iPhone): iOS can bring an old context back 'interrupted' for good, so close
// it now; the first tap or sound after coming back makes a fresh one (owner, 2026-12).
onPageHide(dispose)

interface Master { input: AudioNode }
let master: Master | null = null
const waves = new Map<string, PeriodicWave>()

/** Shared output chain: low-pass (rounds off the highs) then a compressor so peaks stay quiet. */
function masterFor(c: Ctx): AudioNode {
  if (master) return master.input
  let input: AudioNode = c.destination
  try {
    const comp = c.createDynamicsCompressor()
    comp.threshold.value = -20
    comp.ratio.value = 4
    const out = c.createGain()
    out.gain.value = MASTER_GAIN
    out.connect(c.destination)
    comp.connect(out)
    const lp = c.createBiquadFilter()
    lp.type = 'lowpass'
    lp.frequency.value = LOWPASS_HZ
    lp.Q.value = 0.5
    lp.connect(comp)
    input = lp
  } catch { input = c.destination }
  master = { input }
  return input
}

function waveFor(c: Ctx, harm: number[]): PeriodicWave | null {
  const key = harm.join(',')
  const hit = waves.get(key)
  if (hit) return hit
  try {
    const imag = new Float32Array([0, 1, ...harm])
    const w = c.createPeriodicWave(new Float32Array(imag.length), imag)
    waves.set(key, w)
    return w
  } catch { return null }
}

function schedule(c: Ctx, tones: Tone[], volume = 1) {
  const t0 = c.currentTime + 0.01
  const out = masterFor(c)
  for (const t of tones) {
    const osc = c.createOscillator()
    const g = c.createGain()
    const start = t0 + t.at
    const end = start + t.dur
    const wave = t.harm && t.type === 'sine' ? waveFor(c, t.harm) : null
    if (wave) osc.setPeriodicWave(wave)
    else osc.type = t.type
    osc.frequency.setValueAtTime(t.freq, start)
    if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, end)
    g.gain.setValueAtTime(0, start)
    g.gain.linearRampToValueAtTime(t.gain * volume, start + ATTACK)
    g.gain.exponentialRampToValueAtTime(FLOOR, end)
    g.gain.linearRampToValueAtTime(0, end + 0.01)
    osc.connect(g)
    g.connect(out)
    osc.start(start)
    osc.stop(end + 0.03)
  }
}

/**
 * Plays a sound effect if enabled in settings. Never throws; does nothing without Web Audio. `volume` (0-1) scales it: the
 * "Say it in Chinese" round plays its per-card sounds quieter.
 */
export function playSfx(name: Sfx, volume = 1): void {
  const v = Math.max(0, Math.min(1, volume))
  try {
    if (!getSettings().soundEffects) return
    const c = context()
    if (!c) return
    preparePlayback()
    const tones = SOUNDS[name]
    if ((c.state as string) === 'running') { schedule(c, tones, v); return }
    // Suspended or interrupted (iOS): schedule once it really runs again, so the sound is heard now rather than
    // frozen on a stopped clock and let out at some later tap; give up if that takes too long.
    const asked = Date.now()
    let p: Promise<void> | undefined
    try { p = c.resume() } catch { p = undefined }
    if ((c.state as string) === 'running') { schedule(c, tones, v); return }
    let settled = false
    Promise.resolve(p).then(() => {
      settled = true
      if ((c.state as string) === 'running' && Date.now() - asked <= STALE_MS) schedule(c, tones, v)
      else if ((c.state as string) === 'interrupted' && ctx === c) dispose()
    }).catch(() => { settled = true; if (ctx === c) dispose() })
    // iOS can leave resume() pending forever on an interrupted context: replace it so the next sound works.
    setTimeout(() => { if (!settled && ctx === c && (c.state as string) !== 'running') dispose() }, STALE_MS)
  } catch { /* sound is optional */ }
}
