import words from '../data/words.json'
import overrides from '../data/speech-overrides.json'

export interface Word {
  id: string
  book: number
  lesson: number
  order: number
  hanzi: string
  pinyin: string
  english: string
  /** Part of speech from the class deck (e.g. "noun", "state_verb"), when known. */
  pos?: string
  /** Set when this entry repeats an earlier word; reviews go to that word's cards. */
  repeatOf?: string
}

export const WORDS: Word[] = words as Word[]
export const WORDS_BY_ID = new Map(WORDS.map((w) => [w.id, w]))

/** Words that get their own cards (repeats share the original's). */
export const STUDY_WORDS = WORDS.filter((w) => !w.repeatOf)

export const LESSONS: { book: number; lesson: number; words: Word[] }[] = []
for (const w of WORDS) {
  let l = LESSONS.find((x) => x.book === w.book && x.lesson === w.lesson)
  if (!l) LESSONS.push((l = { book: w.book, lesson: w.lesson, words: [] }))
  l.words.push(w)
}

export const BOOKS = [...new Set(LESSONS.map((l) => l.book))]

export const lessonKey = (book: number, lesson: number) => `${book}-${lesson}`

export function findLesson(book: number, lesson: number) {
  return LESSONS.find((l) => l.book === book && l.lesson === lesson)
}

const CJK = /[㐀-鿿]/

/** The characters of a word to practise writing or speaking. */
export function writtenForm(w: Word): string {
  const variants = w.hanzi.split('/').map((v) => v.trim())
  const v = variants.find((x) => CJK.test(x)) ?? variants[0]
  return v.replace(/（.*?）|\(.*?\)/g, '').replace(/[？?！!，,。]/g, '').trim()
}

const SPEECH_OVERRIDES = overrides as unknown as Record<string, { say: string }>

/** The text to send to a speech synthesiser for this word. */
export function speakableText(w: Word): string {
  return SPEECH_OVERRIDES[w.repeatOf ?? w.id]?.say ?? writtenForm(w)
}
