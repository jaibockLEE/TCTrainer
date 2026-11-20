// Wrong answers for the multiple-choice exercises.
import { pinyinTileBank, syllablesOf } from './pinyinPick'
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
 * The bank of toneless syllable tiles for building the pinyin answer (lib/pinyinPick.ts): the word's own syllables and different look-alikes. Shuffled.
 */
export function pinyinTilesFor(w: Word): string[] {
  inventory ??= [...new Set(STUDY_WORDS.flatMap((x) => syllablesOf(displayPinyin(x).split('/')[0]).map((s) => s.base)))].sort()
  return pinyinTileBank(displayPinyin(w), neighbors(w).slice(0, 60).map(displayPinyin), Math.random, inventory)
}

/**
 * Four Chinese options for "Which is the Chinese for this?": the word and other words from nearby lessons, words of
 * the same length first (so the answer can't be spotted by its length), then any others if there are too few.
 */
export function hanziOptions(w: Word): string[] {
  const len = [...w.hanzi].length
  const near = neighbors(w).filter((x) => x.english !== w.english)
  const options = new Set([w.hanzi])
  for (const x of [...near.filter((x) => [...x.hanzi].length === len), ...near]) {
    if (options.size >= 4) break
    options.add(x.hanzi)
  }
  return shuffle([...options])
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
