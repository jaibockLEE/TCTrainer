// Facts shown on a new-word card, derived only from data the app already ships
// (words.json and the lesson file): tone note, per-character breakdown, dialogue lines that use the word.
// Pure, no DOM. Exports: toneNote, wordChars, wordLines, highlightParts.
import { parsePinyin, type Tone } from '../pinyin.ts'
import { WORDS, writtenForm, type Word } from '../vocab.ts'
import type { DialogueLine, LessonFile } from './types.ts'

const CJK = /[㐀-鿿豈-﫿]/

const TONE_NAME: Record<Tone, string> = { 1: 'high and flat', 2: 'rising', 3: 'low dip', 4: 'falling', 5: 'light and short' }
const TONE_ORD: Record<Tone, string> = { 1: '1st tone', 2: '2nd tone', 3: '3rd tone', 4: '4th tone', 5: 'neutral tone' }

/** "Tone: rising (2nd tone)" for one syllable; "Tones: rising + light and short (2nd tone + neutral tone)" for more. '' when unreadable. */
export function toneNote(pinyin: string): string {
  const tones = parsePinyin(pinyin).flatMap((t) => (t.kind === 'syllable' ? [t.tone] : []))
  if (!tones.length) return ''
  const names = tones.map((t) => TONE_NAME[t]).join(' + ')
  const ords = tones.map((t) => TONE_ORD[t]).join(' + ')
  return `${tones.length === 1 ? 'Tone' : 'Tones'}: ${names} (${ords})`
}

export interface CharInfo {
  ch: string
  /** This character's syllable, when the word's pinyin has one syllable per character. */
  pinyin?: string
  /** English of a single-character entry in words.json with the same character and syllable. Never invented. */
  meaning?: string
}

let singles: Map<string, Word[]> | null = null
function singleChars(): Map<string, Word[]> {
  if (singles) return singles
  singles = new Map()
  for (const w of WORDS) {
    const t = writtenForm(w)
    if ([...t].length !== 1 || !CJK.test(t)) continue
    singles.set(t, [...(singles.get(t) ?? []), w])
  }
  return singles
}

/** The characters of a multi-character word with their syllables and known meanings; null for one-character words. */
export function wordChars(w: Word): CharInfo[] | null {
  const chars = [...writtenForm(w)].filter((c) => CJK.test(c))
  if (chars.length < 2) return null
  const syl = parsePinyin(w.pinyin).flatMap((t) => (t.kind === 'syllable' ? [t.text] : []))
  const paired = syl.length === chars.length
  return chars.map((ch, i) => {
    const s = paired ? syl[i] : undefined
    const hit = (singleChars().get(ch) ?? []).find((x) => x.id !== w.id && (!s || x.pinyin.toLowerCase() === s.toLowerCase()))
    return { ch, ...(s ? { pinyin: s } : {}), ...(hit ? { meaning: hit.english } : {}) }
  })
}

export interface Part { text: string; hit: boolean }

/** Splits a line's hanzi so the chunks that are `w` can be highlighted; null when the word is not in the line. */
export function highlightParts(line: DialogueLine, w: Word, ids: ReadonlySet<string>): Part[] | null {
  if (line.segs?.some((s) => s.wordId && ids.has(s.wordId))) {
    const parts: Part[] = []
    for (const s of line.segs) {
      const hit = !!s.wordId && ids.has(s.wordId)
      const last = parts[parts.length - 1]
      if (last && last.hit === hit) last.text += s.h
      else parts.push({ text: s.h, hit })
    }
    return parts
  }
  // No tagged chunk: fall back to the text itself, but only for words of 2+ characters (a single character is too ambiguous).
  const text = writtenForm(w)
  if ([...text].length < 2) return null
  const at = line.hanzi.indexOf(text)
  if (at < 0) return null
  return [
    ...(at > 0 ? [{ text: line.hanzi.slice(0, at), hit: false }] : []),
    { text, hit: true },
    ...(at + text.length < line.hanzi.length ? [{ text: line.hanzi.slice(at + text.length), hit: false }] : []),
  ]
}

export interface LineUse { line: DialogueLine; parts: Part[] }

/** Up to `max` dialogue lines that use the word, shortest first (practice lines before stage directions). */
export function wordLines(lesson: LessonFile, w: Word, max = 2): LineUse[] {
  const root = w.repeatOf ?? w.id
  const ids = new Set([root, w.id, ...WORDS.filter((x) => x.repeatOf === root).map((x) => x.id)])
  const found: LineUse[] = []
  for (const d of lesson.dialogues) {
    for (const line of d.lines) {
      const parts = highlightParts(line, w, ids)
      if (parts) found.push({ line, parts })
    }
  }
  found.sort((a, b) => Number(a.line.practice === false) - Number(b.line.practice === false) || a.line.hanzi.length - b.line.hanzi.length)
  return found.slice(0, max)
}
