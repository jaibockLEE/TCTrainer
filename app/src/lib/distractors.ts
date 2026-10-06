// Wrong answers for the multiple-choice exercises.
import { parsePinyin, withSyllableTone, type Tone } from './pinyin'
import { STUDY_WORDS, type Word } from './vocab'

function shuffle<T>(items: T[]): T[] {
  const a = [...items]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

/** "nǐ / nǐ" → "nǐ"; keeps genuinely different readings like "hàn / hé". */
export function displayPinyin(w: Word): string {
  const parts = w.pinyin.split('/').map((p) => p.trim())
  return parts.every((p) => p === parts[0]) ? parts[0] : w.pinyin
}

/** A lesson's place across all books, so Book 2 Lesson 1 sits right after Book 1's last lesson. */
const position = (w: Word) => w.book * 100 + w.lesson

/** Other words, closest lessons first, in random order within a lesson. */
function neighbours(w: Word): Word[] {
  // Widen the search a few lessons at a time; shuffling every word in every book for each card is slow.
  for (let reach = 2; ; reach *= 2) {
    const near = STUDY_WORDS.filter((x) => x.id !== w.id && x.hanzi !== w.hanzi && Math.abs(position(x) - position(w)) <= reach)
    if (near.length >= 40 || reach > 1000) {
      return shuffle(near).sort((a, b) => Math.abs(position(a) - position(w)) - Math.abs(position(b) - position(w)))
    }
  }
}

const syllableCount = (p: string) => parsePinyin(p).filter((t) => t.kind === 'syllable').length

/**
 * Four pinyin options: the answer, up to two versions of it with one tone
 * changed (the most common mistake), and pinyin from other words.
 */
export function pinyinOptions(w: Word): string[] {
  const answer = displayPinyin(w)
  const options = new Set([answer])
  const tokens = parsePinyin(answer)
  const syllables = tokens.flatMap((t, i) => (t.kind === 'syllable' ? [i] : []))
  for (let tries = 0; tries < 20 && options.size < 3 && syllables.length; tries++) {
    const i = syllables[Math.floor(Math.random() * syllables.length)]
    const current = (tokens[i] as { tone: Tone }).tone
    const others = ([1, 2, 3, 4, 5] as Tone[]).filter((t) => t !== current && (t !== 5 || syllables.length > 1))
    options.add(withSyllableTone(tokens, i, others[Math.floor(Math.random() * others.length)]))
  }
  const count = syllableCount(answer)
  const others = neighbours(w).map(displayPinyin)
  for (const p of [...others.filter((p) => syllableCount(p) === count), ...others]) {
    if (options.size >= 4) break
    if (p.toLowerCase() !== answer.toLowerCase()) options.add(p)
  }
  return shuffle([...options])
}

/** Four English options: the answer and meanings of other words, mostly from nearby lessons. */
export function meaningOptions(w: Word): string[] {
  const options = new Set([w.english])
  for (const x of neighbours(w)) {
    if (options.size >= 4) break
    options.add(x.english)
  }
  return shuffle([...options])
}
