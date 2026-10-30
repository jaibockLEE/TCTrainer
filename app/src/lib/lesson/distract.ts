// Wrong answers for generated lesson steps. Same ideas as lib/distractors.ts,
// but every choice comes from an injected rng and word pool, so a seed always
// yields the same plan (distractors.ts uses Math.random and the global word list).
// Exports: DistractCtx, hanziText, hanziLength, neighbours, pinyinChoices,
// meaningChoices, hanziOptions, clozeOptions, lineDistractors, buildBank.
import { parsePinyin, withSyllableTone, type Tone } from '../pinyin.ts'
import { displayPinyin } from '../distractors.ts'
import { writtenForm, type Word } from '../vocab.ts'
import type { Dialogue, DialogueLine, LessonFile, Seg } from './types.ts'
import { shuffle, type Rng } from './rng.ts'

export interface DistractCtx {
  rng: Rng
  /** Words distractors may come from (normally the study words, no repeats). */
  pool: readonly Word[]
  /** Word ids that must never be used as a distractor. */
  never?: ReadonlySet<string>
}

const CJK = /[㐀-鿿]/g
export const hanziLength = (s: string) => (s.match(CJK) ?? []).length
/** The hanzi shown for a word in a multiple-choice option. */
export const hanziText = (w: Word) => writtenForm(w)

const position = (w: { book: number; lesson: number }) => w.book * 100 + w.lesson
const lc = (s: string) => s.toLowerCase()
const isPunct = (s: Seg) => s.p === ''

/** Pool words, closest lessons first and random within a lesson, minus `skip` and the never-list. */
export function neighbours(dc: DistractCtx, anchor: { book: number; lesson: number }, skip: (w: Word) => boolean): Word[] {
  const at = position(anchor)
  const eligible = dc.pool.filter((x) => !dc.never?.has(x.id) && !skip(x))
  return shuffle(dc.rng, eligible).sort((a, b) => Math.abs(position(a) - at) - Math.abs(position(b) - at))
}

const syllableCount = (p: string) => parsePinyin(p).filter((t) => t.kind === 'syllable').length

/** Up to four pinyin options: the answer, tone-changed versions of it, then other words' pinyin. Shuffled. */
export function pinyinChoices(dc: DistractCtx, w: Word): string[] {
  const answer = displayPinyin(w)
  const seen = new Map<string, string>([[lc(answer), answer]])
  const tokens = parsePinyin(answer)
  const syllables = tokens.flatMap((t, i) => (t.kind === 'syllable' ? [i] : []))
  for (let tries = 0; tries < 20 && seen.size < 3 && syllables.length; tries++) {
    const i = syllables[Math.floor(dc.rng() * syllables.length)]
    const current = (tokens[i] as { tone: Tone }).tone
    const others = ([1, 2, 3, 4, 5] as Tone[]).filter((t) => t !== current && (t !== 5 || syllables.length > 1))
    const v = withSyllableTone(tokens, i, others[Math.floor(dc.rng() * others.length)])
    if (!seen.has(lc(v))) seen.set(lc(v), v)
  }
  const count = syllableCount(answer)
  const others = neighbours(dc, w, (x) => x.id === w.id || x.hanzi === w.hanzi).map(displayPinyin)
  for (const p of [...others.filter((p) => syllableCount(p) === count), ...others]) {
    if (seen.size >= 4) break
    if (!seen.has(lc(p))) seen.set(lc(p), p)
  }
  return shuffle(dc.rng, [...seen.values()])
}

/** Up to four English options: the answer and other words' meanings, mostly from nearby lessons. Shuffled. */
export function meaningChoices(dc: DistractCtx, w: Word): string[] {
  const seen = new Map<string, string>([[lc(w.english), w.english]])
  for (const x of neighbours(dc, w, (x) => x.id === w.id || x.hanzi === w.hanzi)) {
    if (seen.size >= 4) break
    if (!seen.has(lc(x.english))) seen.set(lc(x.english), x.english)
  }
  return shuffle(dc.rng, [...seen.values()])
}

/**
 * Up to four hanzi options: the answer plus words of the same character count
 * from close lessons, preferring ones that share a character with the answer.
 */
export function hanziOptions(dc: DistractCtx, w: Word): string[] {
  const answer = hanziText(w)
  const chars = new Set(answer)
  const len = hanziLength(answer)
  const seen = new Set<string>([answer])
  const near: string[] = []
  for (const x of neighbours(dc, w, (x) => x.id === w.id)) {
    const t = hanziText(x)
    if (!t || seen.has(t)) continue
    seen.add(t)
    near.push(t)
    if (near.length >= 30) break
  }
  const rank = (t: string) => Math.abs(hanziLength(t) - len) * 2 + ([...t].some((c) => chars.has(c)) ? 0 : 1)
  const picked = near.sort((a, b) => rank(a) - rank(b)).slice(0, 3)
  return shuffle(dc.rng, [answer, ...picked])
}

/**
 * Options for a cloze blank: the answer plus 2-3 distractors, shuffled.
 * Sources, in order: lesson words of the same part of speech; other chunks used
 * in this lesson's sentences (this is where grammar particles come from); then
 * words from nearby lessons. Anything already in the sentence is excluded, so
 * only one option can be right.
 */
export function clozeOptions(dc: DistractCtx, lesson: LessonFile, lessonWords: readonly Word[], segs: readonly Seg[], blank: number): string[] {
  const answer = segs[blank].h
  const inSentence = new Set(segs.map((s) => s.h))
  const seen = new Set<string>([answer])
  const out: string[] = []
  const add = (t: string) => {
    if (out.length >= 3 || !t || seen.has(t) || inSentence.has(t)) return
    seen.add(t)
    out.push(t)
  }
  const word = lessonWords.find((w) => w.id === segs[blank].wordId)
  const ok = (w: Word) => !dc.never?.has(w.id)
  if (word?.pos) {
    for (const w of shuffle(dc.rng, lessonWords.filter((x) => ok(x) && x.id !== word.id && x.pos === word.pos))) add(hanziText(w))
  }
  const len = hanziLength(answer)
  const chunks = new Map<string, Seg>()
  for (const d of lesson.dialogues) for (const l of d.lines) for (const s of l.segs ?? []) if (!isPunct(s)) chunks.set(s.h, s)
  for (const g of lesson.grammar) for (const e of g.examples) for (const s of e.segs ?? []) if (!isPunct(s)) chunks.set(s.h, s)
  const sameLen = shuffle(dc.rng, [...chunks.values()].filter((s) => hanziLength(s.h) === len && !(s.wordId && dc.never?.has(s.wordId))))
  for (const s of sameLen) add(s.h)
  const anchor = word ?? lessonWords[0] ?? { book: lesson.book, lesson: lesson.lesson }
  const near = neighbours(dc, anchor, (x) => x.id === word?.id)
  for (const w of [...near.filter((x) => hanziLength(hanziText(x)) === len), ...near]) add(hanziText(w))
  return shuffle(dc.rng, [answer, ...out])
}

/**
 * Other lines to use as wrong answers: the same dialogue first, then the rest of
 * the lesson. `by` says which text must differ from the answer's and from each
 * other ('hanzi' for listen-and-pick-the-line, 'english' for translations).
 */
export function lineDistractors(dc: DistractCtx, lesson: LessonFile, line: DialogueLine, n: number, by: 'hanzi' | 'english' = 'hanzi'): DialogueLine[] {
  const own = lesson.dialogues.find((d: Dialogue) => d.lines.some((l) => l.id === line.id))
  const key = (l: DialogueLine) => (by === 'hanzi' ? l.hanzi : l.english)
  const seen = new Set<string>([key(line), line.hanzi])
  const out: DialogueLine[] = []
  const rest = lesson.dialogues.filter((d) => d !== own).flatMap((d) => d.lines)
  const same = own ? own.lines.filter((l) => l.id !== line.id) : []
  for (const l of [...shuffle(dc.rng, same), ...shuffle(dc.rng, rest)]) {
    if (out.length >= n) break
    if (l.id === line.id || seen.has(key(l)) || seen.has(l.hanzi)) continue
    seen.add(key(l))
    seen.add(l.hanzi)
    out.push(l)
  }
  return out
}

/**
 * The tile bank for a word-order step: the answer tiles plus 1-3 extra tiles
 * (more for longer sentences), shuffled. Extras never repeat a chunk of the
 * answer, so the answer is the only way to use every tile.
 */
export function buildBank(dc: DistractCtx, lesson: LessonFile, answer: readonly Seg[], extra?: number): Seg[] {
  const n = extra ?? (answer.length <= 4 ? 1 : answer.length <= 7 ? 2 : 3)
  const used = new Set(answer.map((s) => s.h))
  const out: Seg[] = []
  const add = (s: Seg) => {
    if (out.length >= n || isPunct(s) || used.has(s.h)) return
    used.add(s.h)
    out.push({ ...s })
  }
  const chunks = new Map<string, Seg>()
  for (const d of lesson.dialogues) for (const l of d.lines) for (const s of l.segs ?? []) if (!isPunct(s)) chunks.set(s.h, s)
  for (const s of shuffle(dc.rng, [...chunks.values()])) add(s)
  if (out.length < n) {
    for (const w of shuffle(dc.rng, dc.pool.filter((x) => !dc.never?.has(x.id)))) {
      if (out.length >= n) break
      add({ h: hanziText(w), p: displayPinyin(w).replace(/\s+/g, '').toLowerCase(), wordId: w.id })
    }
  }
  return shuffle(dc.rng, [...answer.map((s) => ({ ...s })), ...out])
}
