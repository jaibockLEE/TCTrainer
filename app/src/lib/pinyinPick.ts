// "Build the pinyin": questions whose ANSWER is pinyin. The learner fills an answer line with one slot per syllable of the
// word: pick a toneless syllable tile (the word's own syllables plus look-alike distractors), then tap a tone 1-5; the toned
// syllable goes on the line. Right only when every slot has the right sound AND tone.
// Pure, seeded, no DOM. Exports: PinyinSyl, Built, SlotState, syllablesOf, optionText, readingsOf, pinyinTileBank, toneSyllable,
// composeBuilt, gradePinyinBuild, PICK_FAULT_NOTE, TONE_MARK, MAX_LINE_SYLLABLES.
import { ALL_SYLLABLES, parsePinyin, retone, stripTones, type Tone } from './pinyin.ts'
import { shuffle, type Rng } from './lesson/rng.ts'

export interface PinyinSyl {
  /** Toneless written form, erhua 'r' included ("huar"). */
  plain: string
  /** Toneless syllable without the erhua r. */
  base: string
  tone: Tone
}

/** One placed slot: the toneless syllable and the tone chosen for it. */
export interface Built { s: string; tone: number }
/** Per-slot result after checking: right sound and tone, right sound with the wrong tone, or a wrong sound. */
export type SlotState = 'right' | 'tone' | 'sound'

/** Words with more syllables than this are asked as a plain list (the answer line would not fit a phone). */
export const MAX_LINE_SYLLABLES = 6

/** The syllables of a pinyin string (tone marks read; no mark = tone 5). Non-pinyin text is skipped. */
export function syllablesOf(pinyin: string): PinyinSyl[] {
  return parsePinyin(pinyin).flatMap((t) => (t.kind === 'syllable' ? [{ plain: stripTones(t.text).toLowerCase(), base: t.base, tone: t.tone }] : []))
}

/** The toneless text of a pinyin string: its syllables, lower case, joined by one space ("ni hao"). */
export function optionText(pinyin: string): string {
  return syllablesOf(pinyin).map((s) => s.plain).join(' ')
}

/** "hàn / hé" is two accepted readings; plain pinyin is one. */
export const readingsOf = (answer: string): string[] => answer.split('/').map((r) => r.trim()).filter(Boolean)

/** Glyph shown beside each tone number (the neutral tone is a dot). */
export const TONE_MARK: Record<Tone, string> = { 1: 'ˉ', 2: 'ˊ', 3: 'ˇ', 4: 'ˋ', 5: '˙' }

const INITIALS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's']
function split(base: string): [string, string] {
  const ini = INITIALS.find((i) => base.startsWith(i) && base.length > i.length) ?? ''
  return [ini, base.slice(ini.length)]
}
/** How alike two syllables look and sound: same initial and final count most, then the first/last letter and the length. */
function likeness(a: string, b: string): number {
  const [ai, af] = split(a), [bi, bf] = split(b)
  return (ai === bi ? 3 : 0) + (af === bf ? 3 : 0) + (a[0] === b[0] ? 1 : 0) + (a.at(-1) === b.at(-1) ? 1 : 0) - Math.abs(a.length - b.length) * 0.5
}

/**
 * The bank of toneless syllable tiles for an answer, shuffled: the first reading's own syllables (a repeated syllable,
 * as in "māma", gets that many tiles) plus distractors, in total about 4-6 (the word's length + 2, at least 4, at most
 * 6 unless the word itself is longer). Every distractor is a DIFFERENT base syllable: never one the word uses, never a
 * tone-only variant (tones are chosen separately), never a duplicate of another distractor. Distractors are the
 * look-alikes (same initial or final) of the word's syllables, taken from `candidates` (other words' pinyin, nearest
 * lessons first) and then from `inventory` (the data's syllables; with a tiny inventory every syllable the parser knows).
 */
export function pinyinTileBank(answer: string, candidates: readonly string[], rng: Rng, inventory: readonly string[] = []): string[] {
  const own = syllablesOf(readingsOf(answer)[0] ?? '')
  if (!own.length) return []
  const used = new Set(own.map((s) => s.base))
  const total = Math.max(4, Math.min(6, own.length + 2), own.length + 1)
  const want = total - own.length
  const near = (b: string) => Math.max(...own.map((s) => likeness(s.base, b)))
  // Candidates' syllables (with plain text for erhua), nearest lessons first; ranked by likeness, stable.
  const seen = new Set<string>()
  const pool: { plain: string; base: string; i: number }[] = []
  for (const c of candidates) for (const s of syllablesOf(readingsOf(c)[0] ?? '')) {
    if (used.has(s.base) || seen.has(s.base)) continue
    seen.add(s.base)
    pool.push({ plain: s.plain, base: s.base, i: pool.length })
  }
  const out: string[] = []
  for (const p of pool.map((p) => ({ ...p, score: near(p.base) })).sort((a, b) => b.score - a.score || a.i - b.i)) {
    if (out.length >= want) break
    out.push(p.plain)
  }
  // Too few look-alikes in the data (a tiny lesson): the syllable inventory, closest first, from a few of the nearest by seed.
  const syllables = inventory.length >= 12 ? [...new Set(inventory)] : [...new Set([...inventory, ...ALL_SYLLABLES])]
  const rest = syllables.filter((x) => !used.has(x) && !seen.has(x)).map((x, i) => ({ x, i, score: near(x) })).sort((a, b) => b.score - a.score || a.i - b.i)
  for (let k = 0; out.length < want && rest.length; k++) {
    const j = Math.floor(rng() * Math.min(6 + k, rest.length))
    const [pick] = rest.splice(j, 1)
    out.push(pick.x)
  }
  return shuffle(rng, [...own.map((s) => s.plain), ...out])
}

// ---- the answer line as a small state machine (the component only draws it) --------------------------------------------

export interface LineState {
  /** Placed syllables in order: which tile of the bank, and its tone. */
  slots: { tile: number; tone: Tone }[]
  /** The tile selected and waiting for a tone, or null. */
  sel: number | null
}
export type LineAction =
  | { type: 'select'; tile: number }
  | { type: 'tone'; tone: Tone }
  | { type: 'undo' }
  | { type: 'removeFrom'; index: number }
/** Why an action did nothing: a tone with no tile selected, or a tone on a full line. */
export type LineHint = 'pick-first' | 'full'
export const LINE_HINT_TEXT: Record<LineHint, string> = { 'pick-first': 'Pick the sound first, then its tone', full: 'The line is full. Check answer, or Undo' }

export const emptyLine: LineState = { slots: [], sel: null }
/** Check answer is allowed only when every one of the `n` slots is filled. */
export const lineComplete = (s: LineState, n: number) => n > 0 && s.slots.length === n

/**
 * One step of the line. Selecting a tile (a used one is ignored; the selected one again deselects) then a tone places the
 * toned syllable in the next free slot and uses the tile up. A tone with nothing selected, or on a full line, changes
 * nothing and says why in `hint`. Undo removes the last syllable (its tile is free again); removeFrom(i) removes slot i
 * and everything after it. Nothing here ever submits: that is the learner's Check answer.
 */
export function lineStep(s: LineState, a: LineAction, n: number): { state: LineState; hint?: LineHint } {
  switch (a.type) {
    case 'select':
      if (s.slots.some((x) => x.tile === a.tile)) return { state: s }
      return { state: { ...s, sel: s.sel === a.tile ? null : a.tile } }
    case 'tone':
      if (s.sel === null) return { state: s, hint: 'pick-first' }
      if (s.slots.length >= n) return { state: s, hint: 'full' }
      return { state: { slots: [...s.slots, { tile: s.sel, tone: a.tone }], sel: null } }
    case 'undo':
      return s.slots.length ? { state: { ...s, slots: s.slots.slice(0, -1) } } : { state: s }
    case 'removeFrom':
      return a.index >= 0 && a.index < s.slots.length ? { state: { ...s, slots: s.slots.slice(0, a.index) } } : { state: s }
  }
}

/** A toneless syllable with a tone ("xue" + 2 = "xué"; tone 5 stays plain). */
export function toneSyllable(plain: string, tone: number): string {
  const base = syllablesOf(plain)[0]?.base ?? plain
  return retone(plain, base, (tone >= 1 && tone <= 5 ? tone : 5) as Tone)
}

/** The pinyin the line spells, with tone marks, joined by spaces. */
export const composeBuilt = (built: readonly Built[]): string => built.map((b) => toneSyllable(b.s, b.tone)).join(' ')

export const PICK_FAULT_NOTE = { tone: 'Right sound, wrong tone.', sound: 'Different sound.' } as const
export type PickFault = keyof typeof PICK_FAULT_NOTE

/**
 * Grades the line against the answer (any of its readings; the one with most right slots is used for the per-slot
 * result). Correct only when the line is as long as the word and every slot is right in sound and tone.
 * `fault` for a wrong line: 'tone' when every sound is right and only tones are off, else 'sound'.
 */
export function gradePinyinBuild(answer: string, built: readonly Built[]): { correct: boolean; slots: SlotState[]; fault?: PickFault } {
  let best: SlotState[] | null = null
  let bestRight = -1
  for (const reading of readingsOf(answer)) {
    const syl = syllablesOf(reading)
    const slots: SlotState[] = built.map((b, i) => {
      const t = syl[i]
      const base = syllablesOf(b.s)[0]?.base
      if (!t || base !== t.base) return 'sound'
      return t.tone === b.tone ? 'right' : 'tone'
    })
    const full = syl.length === built.length
    const right = slots.reduce((t, x) => t + (x === 'right' ? 2 : x === 'tone' ? 1 : 0), 0) + (full ? 0.5 : 0)
    if (right > bestRight) { bestRight = right; best = full ? slots : slots.map((x, i) => (i >= syl.length ? 'sound' : x)) }
    if (full && slots.every((x) => x === 'right')) return { correct: true, slots }
  }
  const slots = best ?? built.map((): SlotState => 'sound')
  const lenOk = readingsOf(answer).some((r) => syllablesOf(r).length === built.length)
  return { correct: false, slots, fault: lenOk && slots.every((x) => x !== 'sound') ? 'tone' : 'sound' }
}
