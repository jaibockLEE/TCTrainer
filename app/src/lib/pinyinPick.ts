// "Build the pinyin": questions whose ANSWER is pinyin. The learner fills an answer line with one slot per syllable of the
// word: pick a toneless syllable tile (the word's own syllables plus look-alike distractors), then tap a tone 1-5; the toned
// syllable goes on the line. Right only when every slot has the right sound AND tone.
// Pure, seeded, no DOM. Exports: PinyinSyl, Built, SlotState, syllablesOf, optionText, readingsOf, pinyinTileBank, toneSyllable,
// composeBuilt, gradePinyinBuild, ALMOST_MAX_TONES, PICK_FAULT_NOTE, TONE_MARK, MAX_LINE_SYLLABLES.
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

/** Most tiles in a bank: 4 per syllable for up to 4 syllables. A longer word keeps every one of its own syllables inside the cap. */
export const MAX_BANK_TILES = 16
/** Options per syllable: the right one and this many look-alike distractors. */
const DISTRACTORS_PER_SYLLABLE = 3

/**
 * The tile groups of an answer, before they are mixed: one group per syllable of the first reading, each holding that
 * syllable (a repeated one, as in "māma", gets its own copy) and 3 look-alike distractors, every distractor a DIFFERENT
 * base syllable (never one the word uses, never a tone-only variant, never a duplicate of another distractor). A word of
 * more than 4 syllables gets MAX_BANK_TILES in all: its own syllables and as many distractors as fit, shared out in turn.
 * Distractors are the look-alikes (same initial or final) of the group's syllable, taken from `candidates` (other words'
 * pinyin, nearest lessons first) and then from `inventory` (the data's syllables; with a tiny inventory every syllable
 * the parser knows). Exposed for tests; use pinyinTileBank.
 */
export function pinyinTileGroups(answer: string, candidates: readonly string[], rng: Rng, inventory: readonly string[] = []): string[][] {
  const own = syllablesOf(readingsOf(answer)[0] ?? '')
  if (!own.length) return []
  const used = new Set(own.map((s) => s.base))
  const taken = new Set(used)
  const pool: { plain: string; base: string; i: number }[] = []
  const seen = new Set<string>()
  for (const c of candidates) for (const s of syllablesOf(readingsOf(c)[0] ?? '')) {
    if (used.has(s.base) || seen.has(s.base)) continue
    seen.add(s.base)
    pool.push({ plain: s.plain, base: s.base, i: pool.length })
  }
  const syllables = inventory.length >= 12 ? [...new Set(inventory)] : [...new Set([...inventory, ...ALL_SYLLABLES])]
  const rest = syllables.filter((x) => !used.has(x) && !seen.has(x)).map((x, i) => ({ plain: x, base: x, i }))
  // Best untaken look-alike of syllable `at`: from the data's words first (stable ranking), then from the inventory
  // (one of the closest few, by seed).
  const rank = (list: typeof pool, base: string) => list.map((p) => ({ p, score: likeness(base, p.base) })).sort((a, b) => b.score - a.score || a.p.i - b.p.i).map((x) => x.p)
  const ranked = own.map((s) => rank(pool, s.base))
  const restRanked: (typeof pool)[] = [] // ranked on first need (rarely needed: the data has plenty of look-alikes)
  let k = 0
  const pickFor = (at: number): string | null => {
    const hit = ranked[at].find((p) => !taken.has(p.base))
    if (hit) { taken.add(hit.base); return hit.plain }
    restRanked[at] ??= rank(rest, own[at].base)
    const free = restRanked[at].filter((p) => !taken.has(p.base))
    if (!free.length) return null
    const pick = free[Math.floor(rng() * Math.min(6 + k++, free.length))]
    taken.add(pick.base)
    return pick.plain
  }
  const total = Math.min(MAX_BANK_TILES, own.length * (DISTRACTORS_PER_SYLLABLE + 1))
  const groups = own.map((s) => [s.plain])
  const want = Math.max(0, total - own.length)
  for (let added = 0, miss = 0; added < want && miss < own.length;) {
    const at = (added + miss) % own.length
    const d = pickFor(at)
    if (d === null) { miss++; continue }
    miss = 0
    groups[at].push(d)
    added++
  }
  return groups
}

/**
 * The bank of toneless syllable tiles for an answer: pinyinTileGroups mixed into ONE shuffled list (deterministic per
 * seed), never laid out syllable by syllable. The mix is redrawn until no 4 tiles in a row are exactly one syllable's own
 * group, so a word's first row never holds just its first syllable's options.
 */
export function pinyinTileBank(answer: string, candidates: readonly string[], rng: Rng, inventory: readonly string[] = []): string[] {
  const groups = pinyinTileGroups(answer, candidates, rng, inventory)
  const all = groups.flat()
  const key = (xs: readonly string[]) => [...xs].sort().join('|')
  const groupKeys = new Set(groups.map(key))
  const grouped = (bank: readonly string[]) => groups.length > 1 && bank.length > 4 && bank.some((_, i) => i + 4 <= bank.length && groupKeys.has(key(bank.slice(i, i + 4))))
  let bank = shuffle(rng, all)
  for (let tries = 0; tries < 50 && grouped(bank); tries++) bank = shuffle(rng, all)
  return bank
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

/** A wrong line is "almost" (one more try before it counts) with at most this many wrong tones. */
export const ALMOST_MAX_TONES = 2

/**
 * Grades the line against the answer (any of its readings; the one with most right slots is used for the per-slot
 * result). Correct only when the line is as long as the word and every slot is right in sound and tone.
 * `fault` for a wrong line: 'tone' when every sound is right and only tones are off, else 'sound'.
 * `almost` for a wrong line: against one reading, the line is exactly as long, every slot has the right sound
 * (no 'sound' slot) and only 1 to ALMOST_MAX_TONES slots have the wrong tone.
 */
export function gradePinyinBuild(answer: string, built: readonly Built[]): { correct: boolean; slots: SlotState[]; fault?: PickFault; almost?: true } {
  let best: SlotState[] | null = null
  let bestRight = -1
  let almost = false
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
    const tones = slots.filter((x) => x === 'tone').length
    if (full && !slots.includes('sound') && tones >= 1 && tones <= ALMOST_MAX_TONES) almost = true
  }
  const slots = best ?? built.map((): SlotState => 'sound')
  const lenOk = readingsOf(answer).some((r) => syllablesOf(r).length === built.length)
  return { correct: false, slots, fault: lenOk && slots.every((x) => x !== 'sound') ? 'tone' : 'sound', ...(almost ? { almost: true as const } : {}) }
}
