// Every sentence-building (word-order) question the lessons can make, checked against its sentence: the answer is the whole
// sentence WITH its punctuation, placing the answer is right, leaving the punctuation out is wrong (and said so), and the
// feedback sheet's pinyin carries the punctuation too. Covers the guided lessons and the Sentences drill (same builder).
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WORDS } from '../vocab'
import { buildWordOrderStep } from './generate'
import { gradeWordOrder, isPunctText } from './grade'
import { mulberry32 } from './rng'
import { answerPinyin } from './tiles'
import type { LessonFile, Seg } from './types'

const dir = resolve(__dirname, '../../../public/lessons')
const lessons = readdirSync(dir).filter((f) => /^\d+-\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as LessonFile)

/** Tiles with no reading that are not punctuation: a zhuyin letter used as a shape (5-2, 「ㄇ」). */
const NO_READING_WORDS = new Set(['ㄇ'])
const CHINESE_MARKS = /[，。？！、；：「」『』（）⋯─－]/
const noSpace = (s: string) => s.replace(/\s/g, '')

interface Q { where: string; hanzi: string; segs: Seg[] }
const questions: Q[] = []
for (const l of lessons) {
  for (const d of l.dialogues) for (const line of d.lines) if (line.segs?.length) questions.push({ where: `${l.book}-${l.lesson} ${line.id}`, hanzi: line.hanzi, segs: line.segs })
  for (const g of l.grammar) for (const [i, ex] of g.examples.entries()) {
    const e = ex as { segs?: Seg[]; zh?: string; hanzi?: string }
    if (e.segs?.length) questions.push({ where: `${l.book}-${l.lesson} grammar ${g.id ?? ''}#${i}`, hanzi: e.hanzi ?? e.zh ?? e.segs.map((s) => s.h).join(''), segs: e.segs })
  }
}

describe('every word-order question in the lessons', () => {
  const lessonOf = new Map(lessons.map((l) => [`${l.book}-${l.lesson}`, l]))
  const built = questions.flatMap((q) => {
    const lesson = lessonOf.get(q.where.split(' ')[0])!
    const step = buildWordOrderStep('wo', 'dialogue', { rng: mulberry32(1), pool: WORDS }, lesson, q.segs, { english: 'x' })
    return step ? [{ q, step }] : []
  })

  it('there are many (sanity)', () => expect(built.length).toBeGreaterThan(1000))

  it('the answer is the whole sentence, punctuation included', () => {
    const bad = built.filter(({ q, step }) => noSpace(step.answer.map((s) => s.h).join('')) !== noSpace(q.hanzi))
    expect(bad.map(({ q, step }) => [q.where, q.hanzi, step.answer.map((s) => s.h).join('|')])).toEqual([])
  })

  it('every punctuation mark of the sentence is a tile of the answer, and the bank holds every answer tile', () => {
    const bad = built.filter(({ q, step }) => {
      const marks = [...noSpace(q.hanzi)].filter((c) => isPunctText(c)).join('')
      const inAnswer = step.answer.filter((s) => isPunctText(s.h)).map((s) => s.h).join('')
      const bank = step.bank.map((s) => s.h)
      const room = step.answer.every((a) => { const i = bank.indexOf(a.h); if (i < 0) return false; bank.splice(i, 1); return true })
      return marks !== inAnswer || !room
    })
    expect(bad.map(({ q }) => q.where)).toEqual([])
  })

  it('every tile is a word with a reading or a punctuation mark (no unknown marks graded as words)', () => {
    const bad = built.flatMap(({ q, step }) => step.answer.filter((s) => !s.p && !isPunctText(s.h) && !NO_READING_WORDS.has(s.h)).map((s) => `${q.where}: "${s.h}"`))
    expect(bad).toEqual([])
  })

  it('placing the answer is right; the words without their punctuation are wrong, and the learner is told it is the punctuation', () => {
    for (const { q, step } of built) {
      expect(gradeWordOrder(step, step.answer).correct, q.where).toBe(true)
      const words = step.answer.filter((s) => !isPunctText(s.h))
      if (words.length === step.answer.length) continue
      const v = gradeWordOrder(step, words)
      expect(v.correct, q.where).toBe(false)
      expect(v.punctOnly, q.where).toBe(true)
    }
  })

  it('the feedback sheet shows the sentence with its punctuation, and pinyin with matching marks', () => {
    for (const { q, step } of built) {
      const v = gradeWordOrder(step, [])
      expect(noSpace(v.expected), q.where).toBe(noSpace(q.hanzi))
      const py = answerPinyin(step.answer)
      expect(py.length, q.where).toBeGreaterThan(0)
      expect(CHINESE_MARKS.test(py), `${q.where}: ${py}`).toBe(false)
      if (/[。？！]$/.test(q.hanzi)) expect(/[.?!]"?\)?$/.test(py), `${q.where}: ${py}`).toBe(true)
    }
  })
})
