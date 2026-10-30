// Short synthesized sound effects (Web Audio; no asset files). Independent of the speech and
// clip players: stopAudio()/stop hooks never touch this context, and nothing here stops speech.
import { getSettings } from './settings'

export type Sfx = 'correct' | 'wrong' | 'complete' | 'heart-lost'

interface Tone {
  /** Start offset in seconds. */
  at: number
  freq: number
  dur: number
  type: OscillatorType
  gain: number
  /** Optional glide target in Hz. */
  to?: number
}

const note = (at: number, freq: number, dur: number, gain = 0.2, type: OscillatorType = 'sine', to?: number): Tone =>
  ({ at, freq, dur, type, gain, to })

export const SOUNDS: Record<Sfx, Tone[]> = {
  // Bright rising two-note chime (E6 then A6), ~0.4 s.
  correct: [note(0, 1318.5, 0.18, 0.18, 'sine'), note(0.09, 1760, 0.3, 0.18, 'sine')],
  // Soft low two-tone bonk (G3 down to D3), triangle for a mellow timbre, ~0.4 s.
  wrong: [note(0, 196, 0.18, 0.22, 'triangle'), note(0.13, 146.8, 0.27, 0.22, 'triangle')],
  // Rising C major arpeggio, ~1.1 s.
  complete: [
    note(0, 523.25, 0.22), note(0.12, 659.25, 0.22), note(0.24, 783.99, 0.22),
    note(0.36, 1046.5, 0.3), note(0.52, 1318.5, 0.55, 0.16),
  ],
  // Tiny soft thud: a quickly falling low tone, ~0.4 s. Replaces 'wrong' when a heart is lost.
  'heart-lost': [note(0, 180, 0.12, 0.24, 'triangle', 90), note(0.14, 130, 0.26, 0.2, 'triangle', 80)],
}

const ATTACK = 0.008
const RELEASE = 0.05

type Ctx = AudioContext
let ctx: Ctx | null = null
let failed = false

function ctor(): (new () => Ctx) | undefined {
  const g = globalThis as unknown as { AudioContext?: new () => Ctx; webkitAudioContext?: new () => Ctx }
  return g.AudioContext ?? g.webkitAudioContext
}

function context(): Ctx | null {
  if (ctx) return ctx
  if (failed) return null
  try {
    const C = ctor()
    if (!C) { failed = true; return null }
    ctx = new C()
    return ctx
  } catch {
    failed = true
    return null
  }
}

function resume(c: Ctx) {
  try {
    // 'interrupted' is iOS Safari after a call or an app switch; it is not in older lib typings.
    const state = c.state as string
    if (state === 'suspended' || state === 'interrupted') c.resume()?.catch(() => {})
  } catch { /* ignore */ }
}

const GESTURES = ['pointerdown', 'touchend', 'keydown', 'click'] as const

/** Creates and resumes the shared context on the first user gesture (iOS Safari requires it). */
function unlockOnGesture() {
  const target = globalThis as unknown as Partial<EventTarget>
  if (typeof target.addEventListener !== 'function') return
  const handler = () => {
    const c = context()
    if (!c) {
      GESTURES.forEach((e) => target.removeEventListener?.(e, handler, true))
      return
    }
    resume(c)
    if ((c.state as string) === 'running') GESTURES.forEach((e) => target.removeEventListener?.(e, handler, true))
  }
  GESTURES.forEach((e) => target.addEventListener!(e, handler, true))
}

unlockOnGesture()

function schedule(c: Ctx, tones: Tone[]) {
  const t0 = c.currentTime + 0.01
  for (const t of tones) {
    const osc = c.createOscillator()
    const g = c.createGain()
    const start = t0 + t.at
    const end = start + t.dur
    osc.type = t.type
    osc.frequency.setValueAtTime(t.freq, start)
    if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, end)
    g.gain.setValueAtTime(0, start)
    g.gain.linearRampToValueAtTime(t.gain, start + ATTACK)
    g.gain.setValueAtTime(t.gain, Math.max(start + ATTACK, end - RELEASE))
    g.gain.linearRampToValueAtTime(0, end)
    osc.connect(g)
    g.connect(c.destination)
    osc.start(start)
    osc.stop(end + 0.02)
  }
}

/** Plays a sound effect if enabled in settings. Never throws; does nothing without Web Audio. */
export function playSfx(name: Sfx): void {
  try {
    if (!getSettings().soundEffects) return
    const c = context()
    if (!c) return
    resume(c)
    schedule(c, SOUNDS[name])
  } catch { /* sound is optional */ }
}
