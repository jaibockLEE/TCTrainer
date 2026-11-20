import { describe, expect, it } from 'vitest'
import type { ExerciseStep, PlanStep } from './steps.ts'
import {
  initRun, isExerciseStep, reshuffleForRetry, runReducer, summarize,
  type RunAction, type RunState,
} from './runner.ts'
import { mulberry32 } from './rng.ts'

const OK = { correct: true, expected: 'x' }
const BAD = { correct: false, expected: 'x' }

const choice = (n: number): ExerciseStep => ({
  id: `vocab-choice:w${n}`, type: 'vocab-choice', phase: 'vocab', attempt: 0,
  wordId: `w${n}`, mode: 'hanzi-meaning', options: ['a', 'b', 'c', 'd'], answer: 'a',
})
const speak = (n: number): ExerciseStep => ({
  id: `speak-line:l${n}`, type: 'speak-line', phase: 'speak', attempt: 0,
  lineId: `l${n}`, hanzi: '你好', pinyin: 'nǐ hǎo', english: 'hello',
})
const pairs = (n: number): ExerciseStep => ({
  id: `match-pairs:${n}`, type: 'match-pairs', phase: 'vocab', attempt: 0, rightKind: 'english',
  pairs: [{ id: 'a', left: '一', right: 'one' }, { id: 'b', left: '二', right: 'two' }, { id: 'c', left: '三', right: 'three' }],
})
const teach = (n: number): PlanStep => ({
  id: `intro-text:${n}`, type: 'intro-text', phase: 'vocab', attempt: 0, title: 't', body: ['b'],
})

const init = (plan: PlanStep[], extra: Partial<Parameters<typeof initRun>[1]> = {}) =>
  initRun(plan, { seed: 7, now: 1000, ...extra })

const run = (s: RunState, ...actions: RunAction[]) => actions.reduce(runReducer, s)
const right = (): RunAction => ({ type: 'ANSWER', result: { correct: true, ms: 500, verdict: OK } })
const wrong = (): RunAction => ({ type: 'ANSWER', result: { correct: false, ms: 500, verdict: BAD } })
const next: RunAction = { type: 'CONTINUE' }
const ids = (s: RunState) => s.queue.map(x => `${x.id}#${x.attempt}`)
/** Closes the "Fix your mistakes" card when it is up (the section starts once every first showing is done). */
const pastCard = (s: RunState) => (s.fixIntro ? runReducer(s, next) : s)

describe('initRun', () => {
  it('starts in teach phase when the plan opens with a card', () => {
    const s = init([teach(1), choice(1)])
    expect(s.phase).toBe('teach')
    expect(s.current?.id).toBe('intro-text:1')
    expect(s.total).toBe(1)
    expect(s.hearts).toBe(5)
    expect(s.heartsEnabled).toBe(true)
  })
  it('starts in practice when there are no cards', () => {
    expect(init([choice(1)]).phase).toBe('practice')
  })
  it('is done immediately for an empty plan, with no bonus', () => {
    const s = init([])
    expect(s.phase).toBe('done')
    expect(s.xp).toBe(0)
  })
  it('does not mutate or alias the plan', () => {
    const plan = [choice(1)]
    const s = init(plan)
    expect(s.plan).not.toBe(plan)
    expect(s.queue).not.toBe(s.plan)
  })
  it('state is JSON-safe even with hearts off', () => {
    const s = init([choice(1)], { hearts: false })
    expect(s.heartsEnabled).toBe(false)
    expect(JSON.parse(JSON.stringify(s))).toEqual(s)
  })
})

describe('teaching steps', () => {
  it('advance with CONTINUE, never touching hearts, total or progress', () => {
    let s = init([teach(1), teach(2), choice(1)])
    s = run(s, next)
    expect(s.current?.id).toBe('intro-text:2')
    expect(s.phase).toBe('teach')
    s = run(s, next)
    expect(s.current?.id).toBe('vocab-choice:w1')
    expect(s.phase).toBe('practice')
    expect([s.hearts, s.total, s.resolved, s.progress, s.results.length]).toEqual([5, 1, 0, 0, 0])
  })
  it('mid-run cards stay in practice and leave counters alone', () => {
    let s = init([choice(1), teach(1), choice(2)])
    s = run(s, right(), next)
    expect(s.current?.id).toBe('intro-text:1')
    expect(s.phase).toBe('practice')
    const before = { total: s.total, resolved: s.resolved, progress: s.progress, hearts: s.hearts }
    s = run(s, next)
    expect({ total: s.total, resolved: s.resolved, progress: s.progress, hearts: s.hearts }).toEqual(before)
    expect(s.current?.id).toBe('vocab-choice:w2')
  })
  it('ANSWER on a card is ignored', () => {
    const s = init([teach(1), choice(1)])
    expect(run(s, right())).toBe(s)
  })
  it('a teach-only plan finishes with no bonus', () => {
    const s = run(init([teach(1)]), next)
    expect(s.phase).toBe('done')
    expect(s.xp).toBe(0)
  })
})

describe('perfect run', () => {
  it('earns 10 per step plus 30 and finishes with progress 1', () => {
    let s = init([teach(1), choice(1), choice(2), choice(3)])
    s = run(s, next)
    for (let i = 0; i < 3; i++) s = run(s, right(), next)
    expect(s.phase).toBe('done')
    expect(s.current).toBeNull()
    expect(s.hearts).toBe(5)
    expect(s.xp).toBe(10 * 3 + 20 + 10)
    expect(s.progress).toBe(1)
    const sum = summarize(s)
    expect(sum).toMatchObject({
      completed: true, graded: 3, firstTryCorrect: 3, accuracy: 1, wrongAnswers: 0,
      gaveUp: [], missed: [], flawless: true, xp: 60, heartsLeft: 5,
    })
    expect(sum.xpBreakdown).toEqual({ answers: 30, completion: 20, flawless: 10, repeatDiscount: 0 })
  })
  it('speak-line pays 15', () => {
    const s = run(init([speak(1)]), right(), next)
    expect(s.results[0].xp).toBe(15)
    expect(s.xp).toBe(15 + 30)
  })
  describe('speak-line with a speech score', () => {
    const partialAnswer = (score: number): RunAction => ({
      type: 'ANSWER', result: { correct: false, ms: 500, verdict: { correct: false, expected: 'x', score, partial: true } },
    })
    const passAnswer = (score: number): RunAction => ({
      type: 'ANSWER', result: { correct: true, ms: 500, verdict: { correct: true, expected: 'x', score } },
    })
    it('a pass pays the full 15', () => {
      const s = run(init([speak(1)]), passAnswer(78))
      expect(s.results[0]).toMatchObject({ correct: true, xp: 15, heartLost: false })
      expect(s.results[0].partial).toBeUndefined()
    })
    it('partial credit pays proportional XP, loses no heart, is not correct and is not requeued', () => {
      const s = run(init([speak(1), choice(1)]), partialAnswer(60))
      expect(s.results[0]).toMatchObject({ correct: false, partial: true, xp: 9, heartLost: false, gaveUp: true })
      expect(s.hearts).toBe(5)
      expect(s.xp).toBe(9)
      expect(s.queue.filter((q) => q.type === 'speak-line')).toHaveLength(1) // only the one just answered, no retry copy
      expect(s.total).toBe(2)
    })
    it('below 40 pays nothing and still loses no heart', () => {
      const s = run(init([speak(1)]), { type: 'ANSWER', result: { correct: false, ms: 500, verdict: { correct: false, expected: 'x', score: 30 } } })
      expect(s.results[0]).toMatchObject({ correct: false, xp: 0, heartLost: false })
      expect(s.hearts).toBe(5)
    })
    it('partial credit keeps the run from being flawless but never ends it', () => {
      const s = run(init([speak(1)]), partialAnswer(55), next)
      expect(s.phase).toBe('done')
      expect(summarize(s).flawless).toBe(false)
      expect(summarize(s).heartsLost).toBe(0)
    })
    it('ignores partial on other step types', () => {
      const s = run(init([choice(1)]), partialAnswer(60))
      expect(s.results[0].xp).toBe(0)
      expect(s.results[0].partial).toBeUndefined()
    })
  })
  it('records the verdict during feedback, clears it after', () => {
    let s = init([choice(1), choice(2)])
    s = run(s, right())
    expect(s.status).toBe('feedback')
    expect(s.verdict).toEqual(OK)
    s = run(s, next)
    expect(s.status).toBe('asking')
    expect(s.verdict).toBeNull()
  })
  it('ignores CONTINUE before answering and a second ANSWER during feedback', () => {
    const s = init([choice(1), choice(2)])
    expect(run(s, next)).toBe(s)
    const fb = run(s, right())
    expect(run(fb, right())).toBe(fb)
  })
})

describe('wrong answers and requeue', () => {
  it('requeues a copy at the end with attempt+1, costing half a heart (it cracks) and one total', () => {
    let s = init([choice(1), choice(2), choice(3)])
    s = run(s, wrong())
    expect(s.hearts).toBe(5)
    expect(s.mistakes).toBe(1)
    expect(s.total).toBe(4)
    expect(s.resolved).toBe(0)
    expect(ids(s)).toEqual(['vocab-choice:w1#0', 'vocab-choice:w2#0', 'vocab-choice:w3#0', 'vocab-choice:w1#1'])
    s = run(s, next)
    expect(ids(s)).toEqual(['vocab-choice:w2#0', 'vocab-choice:w3#0', 'vocab-choice:w1#1'])
    expect(s.xp).toBe(0)
  })
  it('does not mutate the original step or plan when requeueing', () => {
    const s = run(init([choice(1)]), wrong())
    expect(s.plan[0].attempt).toBe(0)
    expect(s.queue[0].attempt).toBe(0)
    expect(s.queue[1].attempt).toBe(1)
  })
  it('a retry that succeeds pays 4 and resolves', () => {
    let s = init([choice(1)])
    s = run(s, wrong(), next, next /* the Fix your mistakes card */, right(), next)
    expect(s.phase).toBe('done')
    expect(s.results.map(r => [r.attempt, r.correct, r.xp])).toEqual([[0, false, 0], [1, true, 4]])
    const sum = summarize(s)
    expect(sum.graded).toBe(1)
    expect(sum.firstTryCorrect).toBe(0)
    expect(sum.missed).toEqual(['vocab-choice:w1'])
    expect(sum.gaveUp).toEqual([])
    expect(sum.flawless).toBe(false)
    expect(s.xp).toBe(4 + 20) // completion, not flawless
  })
  it('requeues at most MAX_RETRIES (2) times, then gives up', () => {
    let s = init([choice(1), choice(2)])
    s = run(s, wrong(), next)                      // w1#0 wrong -> w1#1 queued
    s = run(s, right(), next, next)                // w2, then the Fix your mistakes card
    expect(s.current?.attempt).toBe(1)
    s = run(s, wrong(), next)                      // w1#1 wrong -> w1#2 queued
    expect(s.current?.attempt).toBe(2)
    expect(s.total).toBe(4)
    s = run(s, wrong())                            // w1#2 wrong -> given up
    expect(s.total).toBe(4)
    expect(s.queue).toHaveLength(1)                // only the current head remains
    expect(s.resolved).toBe(2)
    s = run(s, next)
    expect(s.phase).toBe('done')
    expect(s.mistakes).toBe(3)
    expect(s.hearts).toBe(4) // the third mistake broke the first heart and cracked the second
    const sum = summarize(s)
    expect(sum.gaveUp).toEqual(['vocab-choice:w1'])
    expect(sum.wrongAnswers).toBe(3)
    expect(sum.graded).toBe(2)
    expect(sum.accuracy).toBe(0.5)
    expect(sum.heartsLost).toBe(3)
    expect(s.results.at(-1)?.gaveUp).toBe(true)
  })
  it('reshuffles the copy but keeps the answer', () => {
    const s = run(init([choice(1)]), wrong())
    const copy = s.queue[1] as Extract<ExerciseStep, { type: 'vocab-choice' }>
    expect([...copy.options].sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(copy.answer).toBe('a')
  })
})

describe('reshuffleForRetry', () => {
  it('remaps answerIndex for comprehension and listen-pick', () => {
    const comp: ExerciseStep = {
      id: 'c', type: 'comprehension', phase: 'dialogue', attempt: 0, dialogueId: 'd1', question: '?',
      options: ['p', 'q', 'r', 's'], answerIndex: 2,
    }
    for (let seed = 1; seed < 20; seed++) {
      const out = reshuffleForRetry(comp, mulberry32(seed)) as typeof comp
      expect(out.options[out.answerIndex]).toBe('r')
      expect([...out.options].sort()).toEqual(['p', 'q', 'r', 's'])
    }
    const lp: ExerciseStep = {
      id: 'l', type: 'listen-pick', phase: 'dialogue', attempt: 0, lineId: 'x', ask: 'line', answerIndex: 1,
      options: [0, 1, 2].map(i => ({ hanzi: `h${i}`, pinyin: `p${i}`, english: `e${i}` })),
    }
    for (let seed = 1; seed < 20; seed++) {
      const out = reshuffleForRetry(lp, mulberry32(seed)) as typeof lp
      expect(out.options[out.answerIndex].hanzi).toBe('h1')
    }
  })
  it('reorders the word-order bank and match-pairs, leaving the answer alone', () => {
    const seg = (h: string) => ({ h, p: h })
    const wo: ExerciseStep = {
      id: 'w', type: 'word-order', phase: 'dialogue', attempt: 0, prompt: { english: 'hi' },
      answer: [seg('a'), seg('b'), seg('c')], bank: [seg('a'), seg('b'), seg('c'), seg('d')],
    }
    const out = reshuffleForRetry(wo, mulberry32(3)) as typeof wo
    expect(out.answer).toEqual(wo.answer)
    expect(out.bank.map(s => s.h).sort()).toEqual(['a', 'b', 'c', 'd'])
    expect(out.bank.map(s => s.h)).not.toEqual(['a', 'b', 'c', 'd'])
    const mp = pairs(1)
    const out2 = reshuffleForRetry(mp, mulberry32(3)) as Extract<ExerciseStep, { type: 'match-pairs' }>
    expect(out2.pairs.map(p => p.id).sort()).toEqual(['a', 'b', 'c'])
    expect(out2.pairs.map(p => p.id)).not.toEqual(['a', 'b', 'c'])
  })
  it('returns speak-line unchanged', () => {
    const sp = speak(1)
    expect(reshuffleForRetry(sp, mulberry32(1))).toBe(sp)
  })
})

describe('speak-line and match-pairs', () => {
  it('speak-line failure costs no heart, is not requeued, and is not in XP', () => {
    let s = init([speak(1), choice(1)])
    s = run(s, wrong())
    expect(s.hearts).toBe(5)
    expect(s.total).toBe(2)
    expect(s.queue).toHaveLength(2)
    expect(s.resolved).toBe(1)
    expect(s.results[0]).toMatchObject({ correct: false, heartLost: false, gaveUp: true, xp: 0 })
    s = run(s, next, right(), next)
    expect(s.phase).toBe('done')
    expect(s.hearts).toBe(5)
  })
  it('speak-line heartCost is capped to 0 even if the caller passes 1', () => {
    const s = run(init([speak(1), choice(1)]), { type: 'ANSWER', result: { correct: false, ms: 1, verdict: BAD, heartCost: 1 } })
    expect(s.hearts).toBe(5)
  })
  it('match-pairs costs at most one heart even if the caller passes more', () => {
    const s = run(init([pairs(1)]), { type: 'ANSWER', result: { correct: false, ms: 1, verdict: BAD, heartCost: 2 as 1 } })
    expect(s.mistakes).toBe(1)
    expect(s.hearts).toBe(5)
  })
  it('an explicit heartCost of 0 on a normal step is honoured', () => {
    const s = run(init([choice(1)]), { type: 'ANSWER', result: { correct: false, ms: 1, verdict: BAD, heartCost: 0 } })
    expect(s.hearts).toBe(5)
    expect(s.results[0].heartLost).toBe(false)
  })
  it('a failed match-pairs requeues like any exercise', () => {
    const s = run(init([pairs(1)]), wrong())
    expect(s.queue).toHaveLength(2)
    expect(s.queue[1].attempt).toBe(1)
  })
})

describe('SKIP', () => {
  it('resolves a speak-line with no result, no XP, no heart', () => {
    let s = init([speak(1), choice(1)])
    s = run(s, { type: 'SKIP' })
    expect(s.current?.id).toBe('vocab-choice:w1')
    expect(s.resolved).toBe(1)
    expect(s.skipped).toBe(1)
    expect(s.results).toEqual([])
    expect(s.xp).toBe(0)
    expect(s.progress).toBe(0.5)
    s = run(s, right(), next)
    expect(s.phase).toBe('done')
    const sum = summarize(s)
    expect(sum.skipped).toBe(1)
    expect(sum.graded).toBe(1)
  })
  it('is ignored on other step types, during feedback, and on cards', () => {
    const s = init([choice(1)])
    expect(run(s, { type: 'SKIP' })).toBe(s)
    const t = init([teach(1), speak(1)])
    expect(run(t, { type: 'SKIP' })).toBe(t)
    const fb = run(init([speak(1), choice(1)]), right())
    expect(run(fb, { type: 'SKIP' })).toBe(fb)
  })
  it('skipping the last step finishes the run', () => {
    const s = run(init([speak(1)]), { type: 'SKIP' })
    expect(s.phase).toBe('done')
    expect(s.progress).toBe(1)
  })
})

describe('hearts exhaustion', () => {
  // Every heart has two states (cracked, then broken), so five hearts take TEN mistakes.
  const dying = () => init([choice(1), choice(2), choice(3), choice(4)]) // each wrong requeues, so up to 12 wrongs are possible
  const drain = (s: RunState) => {
    for (let i = 0; i < 10; i++) s = pastCard(run(s, wrong(), i < 9 ? next : { type: 'CONTINUE' }))
    return s
  }

  it('shows feedback first, then out-of-hearts on CONTINUE', () => {
    let s = dying()
    for (let i = 0; i < 9; i++) s = pastCard(run(s, wrong(), next))
    expect(s.hearts).toBe(1) // nine mistakes: four hearts broken, the fifth cracked
    expect(s.mistakes).toBe(9)
    s = run(s, wrong())
    expect(s.mistakes).toBe(10)
    expect(s.hearts).toBe(0)
    expect(s.phase).toBe('practice')
    expect(s.status).toBe('feedback')
    s = run(s, next)
    expect(s.phase).toBe('out-of-hearts')
    expect(s.current).toBeNull()
    expect(run(s, right())).toBe(s)
    expect(run(s, next)).toBe(s)
  })

  it('RESTART_EXERCISES refills hearts, rebuilds the queue and resets XP, results and counters but not progress', () => {
    let s = init([teach(1), choice(1), choice(2), choice(3), speak(1)], { maxHearts: 2 })
    s = run(s, next, right(), next) // 1 correct: resolved 1/4
    const progressBefore = s.progress
    expect(progressBefore).toBeCloseTo(1 / 4)
    for (let i = 0; i < 20 && s.phase === 'practice'; i++) s = run(s, wrong(), next) // speak-line misses are free
    expect(s.phase).toBe('out-of-hearts')
    const shufflesBefore = s.shuffles
    s = run(s, { type: 'RESTART_EXERCISES' })
    expect(s.phase).toBe('practice')
    expect(s.hearts).toBe(2)
    expect(s.mistakes).toBe(0)
    expect(s.xp).toBe(0)
    expect(s.results).toEqual([])
    expect(s.restarts).toBe(1)
    expect(s.resolved).toBe(0)
    expect(s.total).toBe(4)
    expect(s.queue).toHaveLength(4)
    expect(s.queue.every(isExerciseStep)).toBe(true)
    expect(s.queue.every(x => x.attempt === 0)).toBe(true)
    expect(s.queue.map(x => x.id).sort()).toEqual(['speak-line:l1', 'vocab-choice:w1', 'vocab-choice:w2', 'vocab-choice:w3'])
    expect(s.current).toBe(s.queue[0])
    expect(s.progress).toBeGreaterThanOrEqual(progressBefore)
    expect(s.shuffles).toBeGreaterThan(shufflesBefore)
  })

  it('a restart run can finish, but never flawless', () => {
    let s = dying()
    s = drain(s)
    s = run(s, { type: 'RESTART_EXERCISES' })
    for (let i = 0; i < 4; i++) s = run(s, right(), next)
    expect(s.phase).toBe('done')
    expect(s.xp).toBe(40 + 20) // four answers + completion, no flawless
    expect(summarize(s).flawless).toBe(false)
    expect(summarize(s).restarts).toBe(1)
  })

  it('CONTINUE_WITHOUT_HEARTS resumes the queue, stops hearts, and removes both bonuses', () => {
    let s = dying()
    s = drain(s)
    expect(s.phase).toBe('out-of-hearts')
    const queued = ids(s)
    s = run(s, { type: 'CONTINUE_WITHOUT_HEARTS' })
    expect(s.phase).toBe('practice')
    expect(s.heartsEnabled).toBe(false)
    expect(s.heartsOff).toBe(true)
    expect(s.current).toBe(s.queue[0])
    expect(ids(s)).toEqual(queued)
    // wrong answers now cost nothing
    s = run(s, wrong())
    expect(s.hearts).toBe(0)
    expect(s.results.at(-1)?.heartLost).toBe(false)
    s = run(s, next)
    expect(s.phase).toBe('practice') // not out-of-hearts again
    // finish: right answers on whatever remains
    let guard = 0
    while (s.phase === 'practice' && guard++ < 20) s = run(s, right(), next)
    expect(s.phase).toBe('done')
    expect(s.bonus).toEqual({ completion: 0, flawless: 0 })
    expect(s.xp).toBe(summarize(s).xpBreakdown.answers)
  })

  it('if the last try runs out on the final step the run just finishes', () => {
    // Three wrongs on one step (given up at attempt 2) with plenty of hearts: nothing pauses.
    let s = init([choice(1)])
    s = run(s, wrong(), next, next /* card */, wrong(), next, wrong())
    s = run(s, next)
    expect(s.phase).toBe('done')
    // One try left (a cracked last heart) and the final give-up breaks it: the run finishes, no hearts-out pause.
    let t = init([choice(1)], { maxHearts: 2 })
    t = run(t, wrong(), next, next /* card */, wrong(), next)
    t = { ...t, mistakes: 3, hearts: 1 }
    t = run(t, wrong())
    expect(t.mistakes).toBe(4)
    expect(t.hearts).toBe(0)
    t = run(t, next)
    expect(t.phase).toBe('done')
    expect(t.bonus.completion).toBe(20)
  })

  it('RESTART/CONTINUE_WITHOUT_HEARTS are ignored outside out-of-hearts', () => {
    const s = init([choice(1)])
    expect(run(s, { type: 'RESTART_EXERCISES' })).toBe(s)
    expect(run(s, { type: 'CONTINUE_WITHOUT_HEARTS' })).toBe(s)
  })
})

describe('hearts disabled in Settings', () => {
  it('never loses hearts or pauses, and still earns bonuses', () => {
    let s = init([choice(1)], { hearts: false, maxHearts: 2 })
    s = run(s, wrong(), next, next /* card */, wrong(), next, wrong(), next)
    expect(s.hearts).toBe(2)
    expect(s.phase).toBe('done')
    expect(s.bonus.completion).toBe(20)
    expect(s.heartsOff).toBe(false)
    expect(summarize(s).heartsLost).toBe(0)
  })
  it('a hearts-off perfect run is flawless', () => {
    const s = run(init([choice(1)], { hearts: false }), right(), next)
    expect(s.xp).toBe(10 + 20 + 10)
  })
})

describe('hintsUsed', () => {
  it('a hinted correct answer earns no XP, no requeue, no heart, and is not first-try accuracy', () => {
    let s = init([choice(1)])
    s = run(s, { type: 'ANSWER', result: { correct: true, ms: 1, verdict: OK, hintsUsed: true } })
    expect(s.results[0]).toMatchObject({ correct: true, hintsUsed: true, xp: 0 })
    expect(s.queue).toHaveLength(1)
    expect(s.hearts).toBe(5)
    s = run(s, next)
    expect(summarize(s).firstTryCorrect).toBe(0)
  })
})

describe('repeat day', () => {
  it('halves final XP in the summary and reports the discount', () => {
    let s = init([choice(1)], { repeatToday: true })
    s = run(s, right(), next)
    expect(s.xp).toBe(40)
    const sum = summarize(s)
    expect(sum.xp).toBe(20)
    expect(sum.xpBreakdown.repeatDiscount).toBe(-20)
  })
})

describe('progress monotonicity', () => {
  it('never decreases through requeues, skips, restarts and card interleaving', () => {
    const plan: PlanStep[] = [teach(1), choice(1), choice(2), teach(2), pairs(1), speak(1), choice(3)]
    let s = init(plan)
    const rng = mulberry32(99)
    let last = 0
    let guard = 0
    while (s.phase !== 'done' && guard++ < 400) {
      let a: RunAction
      if (s.phase === 'out-of-hearts') a = rng() < 0.5 ? { type: 'RESTART_EXERCISES' } : { type: 'CONTINUE_WITHOUT_HEARTS' }
      else if (s.current && isExerciseStep(s.current) && s.status === 'asking' && !s.fixIntro) {
        if (s.current.type === 'speak-line' && rng() < 0.4) a = { type: 'SKIP' }
        else a = rng() < 0.55 ? wrong() : right()
      } else a = next
      s = runReducer(s, a)
      expect(s.progress).toBeGreaterThanOrEqual(last)
      expect(s.progress).toBeLessThanOrEqual(1)
      last = s.progress
    }
    expect(s.phase).toBe('done')
    expect(s.progress).toBe(1)
  })

  it('stays put when a wrong answer grows total', () => {
    let s = init([choice(1), choice(2), choice(3), choice(4)])
    s = run(s, right(), next, right(), next)
    expect(s.progress).toBe(0.5)
    s = run(s, wrong())
    expect(s.total).toBe(5)
    expect(s.progress).toBe(0.5) // 2/5 would be lower
  })
})

describe('determinism and serializability', () => {
  const script = (): RunAction[] => [
    next, wrong(), next, right(), next, wrong(), next, wrong(), next, right(), next,
  ]
  const plan = () => [teach(1), choice(1), choice(2), pairs(1), choice(3), speak(1)]

  it('same seed and actions give identical states', () => {
    const a = script().reduce(runReducer, init(plan()))
    const b = script().reduce(runReducer, init(plan()))
    expect(a).toEqual(b)
  })
  it('different seeds can give different retry orders', () => {
    const outs = new Set<string>()
    for (let seed = 1; seed < 12; seed++) {
      const s = run(init([choice(1)], { seed }), wrong())
      outs.add((s.queue[1] as Extract<ExerciseStep, { type: 'vocab-choice' }>).options.join(''))
    }
    expect(outs.size).toBeGreaterThan(1)
  })
  it('state survives a JSON round trip mid-run and continues identically', () => {
    const actions = script()
    let a = init(plan())
    let b = init(plan())
    for (const [i, act] of actions.entries()) {
      a = runReducer(a, act)
      b = JSON.parse(JSON.stringify(runReducer(b, act))) as RunState
      expect(b).toEqual(a)
      if (i === 4) expect(a.shuffles).toBeGreaterThan(0)
    }
  })
  it('does not mutate the previous state', () => {
    const s = init([choice(1), choice(2)])
    const snap = JSON.stringify(s)
    run(s, wrong())
    run(s, right())
    expect(JSON.stringify(s)).toBe(snap)
  })
  it('actions carry the clock: durationMs comes from startedAt and the finishing action', () => {
    let s = init([choice(1)], { now: 1000 })
    s = run(s, right(), { type: 'CONTINUE', now: 4500 })
    expect(s.finishedAt).toBe(4500)
    expect(summarize(s).durationMs).toBe(3500)
  })
})

describe('summarize on a partial run', () => {
  it('reports completed false and no bonus', () => {
    const s = run(init([choice(1), choice(2)]), right())
    const sum = summarize(s)
    expect(sum.completed).toBe(false)
    expect(sum.xp).toBe(10)
    expect(sum.graded).toBe(1)
    expect(sum.durationMs).toBe(0)
  })
  it('accuracy is 0 with nothing graded', () => {
    expect(summarize(init([choice(1)])).accuracy).toBe(0)
  })
})
