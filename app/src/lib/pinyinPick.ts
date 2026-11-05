// "Pick the pinyin by its tone": multiple-choice questions whose ANSWER is pinyin. Each option is a DIFFERENT pinyin
// (different base syllable or syllables), shown without tone marks; the learner taps the tone (1-5) on the option they
// think is right, so the answer is right only when the sound AND the tone are right.
// Pure, seeded, no DOM. Exports: PinyinSyl, syllablesOf, optionText, readingsOf, pinyinPickOptions, composePinyin,
// gradePinyinPick, PICK_FAULT_NOTE, TONE_MARK.
import { ALL_SYLLABLES, parsePinyin, retone, stripTones, type Tone } from './pinyin.ts'
import { shuffle, type Rng } from './lesson/rng.ts'

export interface PinyinSyl {
  /** Toneless written form, erhua 'r' included ("huar"). */
  plain: string
  /** Toneless syllable without the erhua r. */
  base: string
  tone: Tone
}

/** The syllables of a pinyin string (tone marks read; no mark = tone 5). Non-pinyin text is skipped. */
export function syllablesOf(pinyin: string): PinyinSyl[] {
  return parsePinyin(pinyin).flatMap((t) => (t.kind === 'syllable' ? [{ plain: stripTones(t.text).toLowerCase(), base: t.base, tone: t.tone }] : []))
}

/** The toneless text of an option: its syllables, lower case, joined by one space ("ni hao"). */
export function optionText(pinyin: string): string {
  return syllablesOf(pinyin).map((s) => s.plain).join(' ')
}

/** Syllables by base only (no tones, no erhua r): what makes two options "the same sound". */
const soundKey = (syl: readonly PinyinSyl[]) => syl.map((s) => s.base).join(' ')

/** "hàn / hé" is two accepted readings; plain pinyin is one. */
export const readingsOf = (answer: string): string[] => answer.split('/').map((r) => r.trim()).filter(Boolean)

/** Glyph shown beside each tone number (the neutral tone is a dot). */
export const TONE_MARK: Record<Tone, string> = { 1: 'ˉ', 2: 'ˊ', 3: 'ˇ', 4: 'ˋ', 5: '˙' }

// ---- similarity ----------------------------------------------------------------

const INITIALS = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's']
function split(base: string): [string, string] {
  const ini = INITIALS.find((i) => base.startsWith(i) && base.length > i.length) ?? ''
  return [ini, base.slice(ini.length)]
}
/** How alike two syllables look and sound: same initial and final count most, then the first letter and the length. */
function likeness(a: string, b: string): number {
  const [ai, af] = split(a), [bi, bf] = split(b)
  return (ai === bi ? 3 : 0) + (af === bf ? 3 : 0) + (a[0] === b[0] ? 1 : 0) + (a.at(-1) === b.at(-1) ? 1 : 0) - Math.abs(a.length - b.length) * 0.5
}
const sequenceLikeness = (a: readonly PinyinSyl[], b: readonly PinyinSyl[]) => a.reduce((t, s, i) => t + (b[i] ? likeness(s.base, b[i].base) : 0), 0)

/**
 * Up to `size` toneless option strings, shuffled: the answer's own (its first reading) plus different pinyin.
 * `candidates` are other words' pinyin in order of preference (nearest lessons first); the same syllable count and
 * the look-alikes are taken first. No option shares its syllables with another or with the answer, so none is a
 * tone-only variant of it. When the candidates run out the rest is built from `inventory` (the syllables seen in
 * the data; with a tiny inventory also every syllable the parser knows): each syllable is replaced by a look-alike one.
 */
export function pinyinPickOptions(answer: string, candidates: readonly string[], rng: Rng, inventory: readonly string[] = [], size = 4): string[] {
  const readings = readingsOf(answer)
  const right = syllablesOf(readings[0] ?? '')
  if (!right.length) return []
  const rightText = right.map((s) => s.plain).join(' ')
  const seen = new Set(readings.map((r) => soundKey(syllablesOf(r))))
  const out: string[] = []
  const pool: { text: string; syl: PinyinSyl[] }[] = []
  for (const c of candidates) {
    const syl = syllablesOf(readingsOf(c)[0] ?? '')
    const text = syl.map((s) => s.plain).join(' ')
    if (!syl.length || seen.has(soundKey(syl))) continue
    seen.add(soundKey(syl))
    pool.push({ text, syl })
  }
  // Stable sort: equal scores keep the caller's order, so "nearest lesson first" still counts.
  const ranked = pool
    .map((p, i) => ({ p, i, score: sequenceLikeness(right, p.syl) - Math.abs(p.syl.length - right.length) * 10 }))
    .sort((a, b) => b.score - a.score || a.i - b.i)
  for (const { p } of ranked) {
    if (out.length >= size - 1) break
    out.push(p.text)
  }
  // Fewer than three look-alikes in the data (a tiny lesson): build them from the syllable inventory.
  // The data's own syllables when there are enough of them (real syllables only); otherwise every syllable the parser knows.
  const syllables = inventory.length >= 12 ? [...new Set(inventory)] : [...new Set([...inventory, ...ALL_SYLLABLES])]
  for (let tries = 0; out.length < size - 1 && tries < 60; tries++) {
    const parts = right.map((s) => {
      const alike = syllables.filter((x) => x !== s.base).map((x, i) => ({ x, i, score: likeness(s.base, x) })).sort((a, b) => b.score - a.score || a.i - b.i)
      // Draw from the closest few so the same options do not come every time.
      return alike[Math.floor(rng() * Math.min(6 + tries, alike.length))]?.x
    })
    if (parts.some((x) => !x)) break
    const text = parts.join(' ')
    if (seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return shuffle(rng, [rightText, ...out])
}

// ---- answering -----------------------------------------------------------------

/** The pinyin an option plus chosen tones spell, with tone marks ("ma" + [2] = "má"). Missing tones are neutral. */
export function composePinyin(option: string, tones: readonly number[]): string {
  return syllablesOf(option).map((s, i) => retone(s.plain, s.base, (tones[i] >= 1 && tones[i] <= 5 ? tones[i] : 5) as Tone)).join(' ')
}

export type PickFault = 'tone' | 'sound'
export const PICK_FAULT_NOTE: Record<PickFault, string> = { tone: 'Right sound, wrong tone.', sound: 'Different sound.' }

/** Right only when the option is the answer's sound AND every tone matches one accepted reading. */
export function gradePinyinPick(answer: string, option: string, tones: readonly number[]): { correct: boolean; fault?: PickFault } {
  const picked = soundKey(syllablesOf(option))
  let soundRight = false
  for (const reading of readingsOf(answer)) {
    const syl = syllablesOf(reading)
    if (soundKey(syl) !== picked) continue
    soundRight = true
    if (syl.length === tones.length && syl.every((s, i) => s.tone === tones[i])) return { correct: true }
  }
  return { correct: false, fault: soundRight ? 'tone' : 'sound' }
}
