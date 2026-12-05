import { describe, expect, it } from 'vitest'
import { WORDS } from '../vocab'
import { buildPlan } from './generate'
import { mulberry32 } from './rng'
import type { ExerciseStep, PlanStep } from './steps'
import type { LessonFile } from './types'
import lesson45 from '../../../public/lessons/4-5.json'
import lesson11 from '../../../public/lessons/1-1.json'

const TEACH = ['intro-vocab', 'intro-text', 'intro-grammar', 'dialogue']
const exercises = (p: PlanStep[]) => p.filter((s): s is ExerciseStep => !TEACH.includes(s.type))

/** What the student is asked: type, target, blank/mode and the correct answer (not the option order). */
export function identity(s: ExerciseStep): string {
  switch (s.type) {
    case 'vocab-choice': return `vc|${s.wordId}|${s.mode}|${s.answer}`
    case 'match-pairs': return `mp|${s.rightKind}|${s.pairs.map((p) => p.id).sort().join(',')}`
    case 'cloze': return `cl|${s.lineId ?? s.segs.map((x) => x.h).join('')}|${s.blank}|${s.segs[s.blank]?.h}`
    case 'word-order': return `wo|${s.lineId}|${'audio' in s.prompt ? 'a' : 't'}`
    case 'listen-pick': return `lp|${s.lineId}|${s.ask}|${s.options[s.answerIndex].hanzi}`
    case 'translate-choice': return `tc|${s.lineId}|${s.answer}`
    case 'comprehension': return `co|${s.question}|${s.options[s.answerIndex]}`
    case 'speak-line': return `sp|${s.lineId}`
    case 'speak-words': return `sw|${s.words.map((w) => w.wordId).join(',')}`
  }
}
const optionOrder = (s: ExerciseStep): string => {
  switch (s.type) {
    case 'vocab-choice': case 'translate-choice': case 'cloze': return s.options.join('|')
    case 'word-order': return s.bank.map((x) => x.h).join('|')
    case 'listen-pick': return s.options.map((o) => o.hanzi).join('|')
    case 'comprehension': return s.options.join('|')
    case 'match-pairs': return s.pairs.map((p) => p.id).join('|')
    default: return ''
  }
}
// A new word's drill steps are the same in every run (fixed order, fixed modes, by design): variety is judged on the rest.
const withIds = (p: PlanStep[]) => exercises(p).filter((s) => s.type !== 'speak-line' && !(s.type === 'vocab-choice' && s.drill))

function overlap(a: PlanStep[], b: PlanStep[]) {
  const A = withIds(a), B = withIds(b)
  const bi = new Set(B.map(identity))
  const same = A.filter((s) => bi.has(identity(s))).length
  const bo = new Set(B.map((s) => `${identity(s)}#${optionOrder(s)}`))
  const sameOrd = A.filter((s) => bo.has(`${identity(s)}#${optionOrder(s)}`)).length
  const n = Math.min(A.length, B.length)
  return { identity: same / n, withOrder: sameOrd / n }
}

const lessons: [string, LessonFile][] = [['4-5', lesson45 as unknown as LessonFile], ['1-1', lesson11 as unknown as LessonFile]]

describe('question variety across seeds', () => {
  for (const [name, lesson] of lessons) {
    const plan = (seed: number) => buildPlan(lesson, { words: WORDS, rng: mulberry32(seed), speakAvailable: true })
    it(`${name}: same seed gives the identical plan`, () => {
      expect(plan(77)).toEqual(plan(77))
    })
    it(`${name}: different seeds differ substantially`, { timeout: 30_000 }, () => {
      const plans = Array.from({ length: 16 }, (_, i) => plan(1000 + i * 7919))
      let id = 0, ord = 0, n = 0
      for (let i = 0; i < plans.length; i++) for (let j = i + 1; j < plans.length; j++) {
        const o = overlap(plans[i], plans[j]); id += o.identity; ord += o.withOrder; n++
      }
      expect(id / n).toBeLessThan(0.5)
      expect(ord / n).toBeLessThan(0.25)
    })
    it(`${name}: a word is quizzed in different modes across runs, and the question counts move a little`, { timeout: 30_000 }, () => {
      const modes = new Map<string, Set<string>>()
      const counts = new Set<number>()
      for (let i = 0; i < 20; i++) {
        const p = plan(500 + i)
        counts.add(p.filter((s) => s.type === 'cloze' || s.type === 'listen-pick' || s.type === 'translate-choice').length)
        for (const s of p) if (s.type === 'vocab-choice') modes.set(s.wordId, (modes.get(s.wordId) ?? new Set()).add(s.mode))
      }
      expect([...modes.values()].filter((m) => m.size >= 2).length / modes.size).toBeGreaterThan(0.9)
      expect(counts.size).toBeGreaterThan(1)
    })

    it(`${name}: steers away from the sentences of the previous run`, { timeout: 30_000 }, () => {
      const lines = (p: PlanStep[]) => new Set(exercises(p).flatMap((s) => ('lineId' in s && s.lineId ? [s.lineId] : [])))
      let shared = 0, sharedAvoiding = 0
      for (let i = 0; i < 8; i++) {
        const prev = lines(plan(300 + i))
        const next = buildPlan(lesson, { words: WORDS, rng: mulberry32(900 + i), speakAvailable: true })
        const again = buildPlan(lesson, { words: WORDS, rng: mulberry32(900 + i), speakAvailable: true, avoidLines: prev })
        shared += [...lines(next)].filter((l) => prev.has(l)).length
        sharedAvoiding += [...lines(again)].filter((l) => prev.has(l)).length
      }
      // A small lesson uses every sentence in every run, so there is nothing to steer away from.
      if (name === '4-5') expect(sharedAvoiding).toBeLessThan(shared)
      else expect(sharedAvoiding).toBeLessThanOrEqual(shared)
    })
  }
})
