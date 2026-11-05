// Wrong answers for the multiple-choice exercises.
import { pinyinPickOptions, syllablesOf } from './pinyinPick'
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
function neighbors(w: Word): Word[] {
  // Widen the search a few lessons at a time; shuffling every word in every book for each card is slow.
  for (let reach = 2; ; reach *= 2) {
    const near = STUDY_WORDS.filter((x) => x.id !== w.id && x.hanzi !== w.hanzi && Math.abs(position(x) - position(w)) <= reach)
    if (near.length >= 40 || reach > 1000) {
      return shuffle(near).sort((a, b) => Math.abs(position(a) - position(w)) - Math.abs(position(b) - position(w)))
    }
  }
}

let inventory: string[] | null = null
/**
 * Four toneless pinyin options for "tap the tone on the right pinyin" (lib/pinyinPick.ts): the answer's sound and
 * three DIFFERENT pinyin (never a tone-only variant of it). Shuffled.
 */
export function pinyinPickOptionsFor(w: Word): string[] {
  inventory ??= [...new Set(STUDY_WORDS.flatMap((x) => syllablesOf(displayPinyin(x).split('/')[0]).map((s) => s.base)))].sort()
  return pinyinPickOptions(displayPinyin(w), neighbors(w).slice(0, 60).map(displayPinyin), Math.random, inventory)
}

/** Four English options: the answer and meanings of other words, mostly from nearby lessons. */
export function meaningOptions(w: Word): string[] {
  const options = new Set([w.english])
  for (const x of neighbors(w)) {
    if (options.size >= 4) break
    options.add(x.english)
  }
  return shuffle([...options])
}
