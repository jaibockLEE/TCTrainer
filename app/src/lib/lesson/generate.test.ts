import { describe, expect, it } from 'vitest'
import { WORDS } from '../vocab'
import type { Word } from '../vocab'
import mini from './__fixtures__/mini.json'
import { syllablesOf } from '../pinyinPick'
import { buildPlan, reshuffle, type PlanContext } from './generate'
import { gradeStep } from './grade'
import { hashSeed, mulberry32 } from './rng'
import type { AuthoredStep, ExerciseStep, PlanStep } from './steps'
import type { DialogueLine, LessonFile, Seg } from './types'
import { validateLesson } from './validate'
import lesson45 from '../../../public/lessons/4-5.json'
import lesson11 from '../../../public/lessons/1-1.json'

const base = mini as unknown as LessonFile
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x))
const ctx = (seed = 1, over: Partial<PlanContext> = {}): PlanContext => ({ words: WORDS, rng: mulberry32(seed), speakAvailable: true, ...over })
const types = (p: PlanStep[]) => p.map((s) => s.type)
const TEACH = ['intro-vocab', 'intro-text', 'intro-grammar', 'dialogue']
/** The exercises that count against maxExercises: a new word's drill steps (and write-word steps) do not, see drills(). */
const exercises = (p: PlanStep[]) => p.filter((s): s is ExerciseStep => !TEACH.includes(s.type) && !(s.type === 'vocab-choice' && s.drill))
/** Whether the options hold the answer: once, or for tile steps every syllable of it (a repeated one as often as it occurs). */
const holdsAnswer = (s: Extract<ExerciseStep, { type: 'vocab-choice' }>) => (s.pick === 'tiles'
  ? syllablesOf(s.answer.split('/')[0]).every((y) => s.options.filter((o) => o === y.plain).length === syllablesOf(s.answer.split('/')[0]).filter((z) => z.plain === y.plain).length)
  : s.options.filter((o) => o === s.answer).length === 1)
const metaOnly = (): LessonFile => ({ ...base, intro: [], dialogues: [], grammar: [], steps: undefined, audio: undefined, generate: undefined })

const seg = (h: string, p = h, wordId?: string): Seg => ({ h, p, ...(wordId ? { wordId } : {}) })
const punct = (h: string): Seg => ({ h, p: '' })
function line(id: string, segs: Seg[], over: Partial<DialogueLine> = {}): DialogueLine {
  return {
    id, speaker: 'A', hanzi: segs.map((s) => s.h).join(''), pinyin: segs.map((s) => s.p).filter(Boolean).join(' '), english: `English ${id}`,
    segs, audio: { track: 'text', start: 0, end: 1 }, ...over,
  }
}

/** A lesson with many lines, built on real Book 4 L5 words, to exercise every generator. */
function bigLesson(): LessonFile {
  const lw = WORDS.filter((w) => w.book === 4 && w.lesson === 5)
  const lines: DialogueLine[] = Array.from({ length: 14 }, (_, i) => {
    const w1 = lw[i % lw.length], w2 = lw[(i + 3) % lw.length]
    return line(`d1-${i + 1}`, [seg('你', 'nǐ'), seg(w1.hanzi, 'x', w1.id), seg('和', 'hé'), seg(w2.hanzi, 'y', w2.id), seg('嗎', 'ma'), punct('？')], {
      speaker: i % 2 ? 'B' : 'A', english: `English sentence ${i + 1}`, practice: true,
    })
  })
  return {
    ...clone(base), steps: undefined,
    dialogues: [{ id: 'd1', speakers: base.dialogues[0].speakers, lines }],
  }
}

describe('buildPlan: fixture lesson', () => {
  it('is deterministic for a seed and varies with another', () => {
    const a = buildPlan(base, ctx(5)), b = buildPlan(base, ctx(5)), c = buildPlan(base, ctx(6))
    expect(a).toEqual(b)
    expect(JSON.stringify(a)).not.toBe(JSON.stringify(c))
  })

  it('does not mutate the lesson', () => {
    const copy = clone(base)
    buildPlan(base, ctx(2))
    expect(base).toEqual(copy)
  })

  it('has unique ids, attempt 0, a known phase and JSON-serializable steps', () => {
    const plan = buildPlan(base, ctx(3))
    expect(new Set(plan.map((s) => s.id)).size).toBe(plan.length)
    for (const s of plan) {
      expect(s.attempt).toBe(0)
      expect(['vocab', 'dialogue', 'grammar', 'speak']).toContain(s.phase)
    }
    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan)
  })

  it('starts with the goals card and the whole dialogue, then vocab, dialogue exercises, grammar, speak', () => {
    const plan = buildPlan(base, ctx(3))
    const firstIntro = plan.findIndex((s) => s.type === 'intro-vocab')
    expect(firstIntro).toBeGreaterThan(0)
    const lead = plan.slice(0, firstIntro)
    expect(lead.every((s) => s.type === 'intro-text' || s.type === 'dialogue')).toBe(true)
    expect(lead[lead.length - 1].type).toBe('dialogue')
    expect(lead.some((s) => s.type === 'dialogue' && s.again)).toBe(false)
    // After the lead the blocks keep their order.
    const rank = { vocab: 0, write: 1, dialogue: 2, grammar: 3, speak: 4 }
    const order = plan.slice(firstIntro).filter((s) => !(s.type === 'dialogue' && s.again)).map((s) => rank[s.phase])
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(new Set(plan.map((s) => s.phase)).size).toBe(4)
  })

  it('plays the dialogue a second time (not gated) right before the speak-line steps', () => {
    const plan = buildPlan(base, ctx(3))
    const again = plan.findIndex((s) => s.type === 'dialogue' && s.again)
    const firstSpeak = plan.findIndex((s) => s.type === 'speak-line')
    expect(again).toBeGreaterThan(0)
    expect(again).toBe(firstSpeak - 1)
    expect(plan.filter((s) => s.type === 'dialogue')).toHaveLength(2)
    expect(buildPlan(base, ctx(3, { speakAvailable: false })).some((s) => s.type === 'dialogue' && s.again)).toBe(false)
  })

  it('honors a custom flow', () => {
    const lesson = { ...clone(base), generate: { flow: ['grammar', 'speak'] as ('grammar' | 'speak')[] } }
    const phases = new Set(buildPlan(lesson, ctx(3)).map((s) => s.phase))
    expect([...phases].sort()).toEqual(['grammar', 'speak'])
  })

  it('includes the authored steps unchanged and places them by phase', () => {
    const plan = buildPlan(base, ctx(4))
    for (const a of base.steps!) expect(plan.find((s) => s.id === a.id)).toEqual(a)
    expect(plan.find((s) => s.id === 'cloze:g1-1')!.phase).toBe('grammar')
    expect(plan.find((s) => s.id === 'comprehension:d1-q1')!.phase).toBe('dialogue')
  })

  it('generated steps validate when stored as authored steps', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const plan = buildPlan(bigLesson(), ctx(seed))
      const ok = exercises(plan).filter((s): s is AuthoredStep => ['cloze', 'word-order', 'comprehension', 'translate-choice', 'vocab-choice'].includes(s.type))
      expect(ok.length).toBeGreaterThan(10)
      const r = validateLesson({ ...clone(bigLesson()), steps: ok })
      expect(r.ok ? [] : r.errors).toEqual([])
    }
  })

  it('skips speak-line when recording is unavailable', () => {
    expect(types(buildPlan(base, ctx(1, { speakAvailable: false })))).not.toContain('speak-line')
    expect(types(buildPlan(base, ctx(1)))).toContain('speak-line')
  })

  it('a lesson without audio still gets listening steps (read by the computer voice)', () => {
    const noaudio = clone(base)
    for (const l of noaudio.dialogues[0].lines) delete l.audio
    const plan = buildPlan(noaudio, ctx(1))
    expect(types(plan)).toContain('listen-pick')
    for (const s of plan) if (s.type === 'listen-pick') expect(s.audio).toBeUndefined()
    expect(plan.some((s) => s.type === 'word-order' && 'audio' in s.prompt)).toBe(false)
  })
})

describe('buildPlan: metadata-only lesson', () => {
  it('yields a vocab-only plan', () => {
    const plan = buildPlan(metaOnly(), ctx(1))
    expect(plan.length).toBeGreaterThan(0)
    expect(new Set(plan.map((s) => s.phase))).toEqual(new Set(['vocab']))
    expect(types(plan)).toContain('intro-vocab')
    expect(types(plan)).toContain('vocab-choice')
    const r = validateLesson({ ...metaOnly(), steps: exercises(plan).filter((s): s is AuthoredStep => s.type === 'vocab-choice') })
    expect(r.ok).toBe(true)
  })

  it('introduces every new word exactly once, in order, in batches of 4', () => {
    const plan = buildPlan(metaOnly(), ctx(1))
    const intro = plan.filter((s) => s.type === 'intro-vocab').flatMap((s) => (s.type === 'intro-vocab' ? s.wordIds : []))
    const seen = new Set<string>()
    const lw = WORDS.filter((w) => w.book === 4 && w.lesson === 5).filter((w) => {
      const k = `${w.hanzi}|${w.english}`
      return !seen.has(k) && !!seen.add(k)
    }).map((w) => w.id)
    expect(intro).toEqual(lw)
    for (const s of plan) if (s.type === 'intro-vocab') expect(s.wordIds.length).toBeLessThanOrEqual(4)
  })

  it('every vocab-choice has the answer once among unique options, after its intro', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const plan = buildPlan(metaOnly(), ctx(seed))
      const introduced = new Set<string>()
      for (const s of plan) {
        if (s.type === 'intro-vocab') s.wordIds.forEach((id) => introduced.add(id))
        if (s.type === 'vocab-choice') {
          expect(holdsAnswer(s)).toBe(true)
          if (s.pick !== 'tiles') expect(new Set(s.options.map((o) => o.toLowerCase())).size).toBe(s.options.length)
          expect(s.options.length).toBeGreaterThanOrEqual(2)
          expect(s.options.length).toBeLessThanOrEqual(s.pick === 'tiles' ? 16 : 4)
          expect(introduced.has(s.wordId)).toBe(true)
        }
      }
    }
  })

  it('has about one match-pairs per two batches, with unique sides', () => {
    const plan = buildPlan(metaOnly(), ctx(2, { maxExercises: 999 }))
    const mp = plan.filter((s) => s.type === 'match-pairs')
    expect(mp.length).toBeGreaterThanOrEqual(2)
    for (const s of mp) {
      if (s.type !== 'match-pairs') continue
      expect(s.pairs.length).toBeGreaterThanOrEqual(3)
      expect(s.pairs.length).toBeLessThanOrEqual(5)
      expect(new Set(s.pairs.map((p) => p.right)).size).toBe(s.pairs.length)
      expect(new Set(s.pairs.map((p) => p.left)).size).toBe(s.pairs.length)
    }
  })

  it('a lesson with no words at all yields an empty plan, not an error', () => {
    expect(buildPlan({ ...metaOnly(), book: 9, lesson: 9, id: '9-9' }, ctx(1))).toEqual([])
  })
})

describe('buildPlan: tiny and odd vocab lists', () => {
  const w = (id: string, hanzi: string, pinyin: string, english: string, extra: Partial<Word> = {}): Word => ({ id, book: 7, lesson: 1, order: Number(id.split('-')[2]), hanzi, pinyin, english, ...extra })
  const lesson7 = (): LessonFile => ({ ...metaOnly(), book: 7, lesson: 1, id: '7-1' })

  it('one word and nothing to borrow from: no impossible question', () => {
    const plan = buildPlan(lesson7(), ctx(1, { words: [w('b7-1-1', '好', 'hǎo', 'good')] }))
    for (const s of plan) if (s.type === 'vocab-choice') expect(s.options.length).toBeGreaterThanOrEqual(2)
    expect(plan.some((s) => s.type === 'match-pairs')).toBe(false)
  })

  it('two words give valid questions and no match-pairs', () => {
    const words = [w('b7-1-1', '好', 'hǎo', 'good'), w('b7-1-2', '大', 'dà', 'big')]
    const plan = buildPlan(lesson7(), ctx(1, { words }))
    const q = plan.filter((s) => s.type === 'vocab-choice')
    expect(q.length).toBeGreaterThan(0)
    for (const s of q) if (s.type === 'vocab-choice') expect(holdsAnswer(s)).toBe(true)
    expect(plan.some((s) => s.type === 'match-pairs')).toBe(false)
  })

  it('tiny lists are quizzed twice with different modes', () => {
    const words = [w('b7-1-1', '好', 'hǎo', 'good'), w('b7-1-2', '大', 'dà', 'big'), w('b7-1-3', '小', 'xiǎo', 'small')]
    const q = buildPlan(lesson7(), ctx(1, { words })).filter((s) => s.type === 'vocab-choice')
    expect(q.filter((s) => s.type === 'vocab-choice' && !s.drill)).toHaveLength(6)
    expect(q.filter((s) => s.type === 'vocab-choice' && s.drill)).toHaveLength(3)
    expect(new Set(q.map((s) => (s.type === 'vocab-choice' ? s.mode : ''))).size).toBeGreaterThan(1)
  })

  it('duplicate words (same hanzi and meaning) are quizzed once and never offer themselves', () => {
    const words = [w('b7-1-1', '好', 'hǎo', 'good'), w('b7-1-2', '好', 'hǎo', 'good', { repeatOf: 'b7-1-1' }), w('b7-1-3', '大', 'dà', 'big'), w('b7-1-4', '小', 'xiǎo', 'small')]
    const vc = buildPlan(lesson7(), ctx(1, { words })).filter((s) => s.type === 'vocab-choice')
    expect(vc.filter((s) => s.type === 'vocab-choice' && s.wordId === 'b7-1-2')).toHaveLength(0)
    for (const s of vc) if (s.type === 'vocab-choice') expect(new Set(s.options).size).toBe(s.options.length)
  })

  it('homophone words get distinct pinyin options', () => {
    const words = [w('b7-1-1', '是', 'shì', 'to be'), w('b7-1-2', '事', 'shì', 'matter'), w('b7-1-3', '市', 'shì', 'city'), w('b7-1-4', '室', 'shì', 'room')]
    for (let seed = 1; seed < 6; seed++) {
      for (const s of buildPlan(lesson7(), ctx(seed, { words })))
        if (s.type === 'vocab-choice' && s.mode.endsWith('pinyin')) {
          expect(new Set(s.options.map((o) => o.toLowerCase())).size).toBe(s.options.length)
          expect(holdsAnswer(s)).toBe(true)
        }
    }
  })

  it('known words (and repeats of known words) get quiz steps but no intro card; other repeats are introduced', () => {
    const words = [w('b7-1-1', '好', 'hǎo', 'good'), w('b7-1-2', '大', 'dà', 'big', { repeatOf: 'b1-1-1' }), w('b7-1-3', '小', 'xiǎo', 'small'), w('b7-1-4', '多', 'duō', 'many')]
    const plan = buildPlan(lesson7(), ctx(1, { words, knownWordIds: new Set(['b7-1-3']) }))
    const intro = plan.filter((s) => s.type === 'intro-vocab').flatMap((s) => (s.type === 'intro-vocab' ? s.wordIds : []))
    expect(intro).toEqual(['b7-1-1', 'b7-1-2', 'b7-1-4'])
    const knownRepeat = buildPlan(lesson7(), ctx(1, { words, knownWordIds: new Set(['b1-1-1']) }))
    expect(knownRepeat.filter((s) => s.type === 'intro-vocab').flatMap((s) => (s.type === 'intro-vocab' ? s.wordIds : []))).toEqual(['b7-1-1', 'b7-1-3', 'b7-1-4'])
    const quizzed = new Set(plan.flatMap((s) => (s.type === 'vocab-choice' ? [s.wordId] : [])))
    expect([...quizzed].sort()).toEqual(['b7-1-1', 'b7-1-2', 'b7-1-3', 'b7-1-4'])
  })

  it('skips the intro card when every word in a batch is known', () => {
    const words = [w('b7-1-1', '好', 'hǎo', 'good'), w('b7-1-2', '大', 'dà', 'big')]
    const plan = buildPlan(lesson7(), ctx(1, { words, knownWordIds: new Set(['b7-1-1', 'b7-1-2']) }))
    expect(types(plan)).not.toContain('intro-vocab')
    expect(types(plan)).toContain('vocab-choice')
  })

  it('neverDistract keeps listed words out of the options', () => {
    const lw = WORDS.filter((x) => x.book === 4 && x.lesson === 5)
    const never = WORDS.filter((x) => x.book === 4 && x.lesson === 4).map((x) => x.id)
    const banned = new Set(WORDS.filter((x) => never.includes(x.id) && !lw.some((l) => l.english === x.english)).map((x) => x.english))
    const lesson = { ...metaOnly(), generate: { neverDistract: never } }
    for (let seed = 1; seed < 6; seed++)
      for (const s of buildPlan(lesson, ctx(seed)))
        if (s.type === 'vocab-choice' && s.mode.endsWith('meaning')) for (const o of s.options) expect(banned.has(o)).toBe(false)
  })
})

describe('buildPlan: nothing is quizzed before it is introduced', () => {
  const wordsOf = (s: PlanStep): string[] => {
    if (s.type === 'vocab-choice') return [s.wordId]
    if (s.type === 'match-pairs') return s.pairs.map((p) => p.id)
    if (s.type === 'cloze' && s.phase === 'dialogue') return s.segs[s.blank].wordId ? [s.segs[s.blank].wordId!] : []
    return []
  }
  const key = (id: string) => { const w = WORDS.find((x) => x.id === id)!; return `${w.hanzi}|${w.english}` }
  it('holds for real lessons across seeds, with and without known words', () => {
    const lessons = [lesson45 as unknown as LessonFile, lesson11 as unknown as LessonFile]
    for (const lesson of lessons) {
      for (const seed of [1, 2, 3]) {
        for (const known of [undefined, new Set(WORDS.filter((w) => w.book === lesson.book && w.lesson === lesson.lesson && w.order % 3 === 0).map((w) => w.id))]) {
          const seen = new Set<string>()
          for (const s of buildPlan(lesson, ctx(seed, { knownWordIds: known, maxExercises: 999 }))) {
            if (s.type === 'intro-vocab') s.wordIds.forEach((id) => seen.add(key(id)))
            for (const id of wordsOf(s)) {
              const w = WORDS.find((x) => x.id === id)!
              expect(seen.has(key(id)) || !!known?.has(w.repeatOf ?? id), `${lesson.id} seed ${seed}: ${s.id} quizzes ${id}`).toBe(true)
            }
          }
        }
      }
    }
  })
})

describe('buildPlan: dialogue and grammar generators', () => {
  it('produces each sentence step type for a rich lesson', () => {
    const plan = buildPlan(bigLesson(), ctx(1, { maxExercises: 999 }))
    const t = new Set<string>(types(plan))
    for (const k of ['listen-pick', 'cloze', 'word-order', 'translate-choice', 'comprehension', 'speak-line', 'dialogue']) expect(t.has(k)).toBe(true)
    expect(plan.filter((s) => s.type === 'word-order' && 'audio' in s.prompt)).toHaveLength(1)
    // Counts vary per run (base, or base + 1).
    const n = (type: string) => plan.filter((s) => s.type === type).length
    expect(n('cloze')).toBeGreaterThanOrEqual(3)
    expect(n('cloze')).toBeLessThanOrEqual(4)
    expect(n('listen-pick')).toBeGreaterThanOrEqual(2)
    expect(n('listen-pick')).toBeLessThanOrEqual(3)
    expect(n('translate-choice')).toBeGreaterThanOrEqual(2)
    expect(n('translate-choice')).toBeLessThanOrEqual(3)
  })

  it('cloze blanks a vocabulary chunk, once in the options, never punctuation', () => {
    for (let seed = 1; seed <= 10; seed++)
      for (const s of buildPlan(bigLesson(), ctx(seed, { maxExercises: 999 })))
        if (s.type === 'cloze') {
          expect(s.segs[s.blank].p).not.toBe('')
          expect(s.segs[s.blank].wordId).toBeTruthy()
          expect(s.options.filter((o) => o === s.segs[s.blank].h)).toHaveLength(1)
          expect(s.options.length).toBeGreaterThanOrEqual(2)
          expect(s.options.length).toBeLessThanOrEqual(4)
          for (const o of s.options) if (o !== s.segs[s.blank].h) expect(s.segs.some((g) => g.h === o)).toBe(false)
        }
  })

  it('word-order answers are the whole line, punctuation included; the bank adds 1-3 extra words', () => {
    const lesson = bigLesson()
    const lines = new Map(lesson.dialogues.flatMap((d) => d.lines).map((l) => [l.id, l]))
    const count = (hs: string[]) => hs.reduce<Record<string, number>>((m, h) => ({ ...m, [h]: (m[h] ?? 0) + 1 }), {})
    let withMarks = 0
    for (let seed = 1; seed <= 10; seed++)
      for (const s of buildPlan(lesson, ctx(seed, { maxExercises: 999 })))
        if (s.type === 'word-order') {
          const marks = s.bank.filter((t) => t.p === '')
          const answerWords = s.answer.filter((t) => t.p !== '')
          const words = s.bank.filter((t) => t.p !== '')
          expect(words.length - answerWords.length).toBeGreaterThanOrEqual(1)
          expect(words.length - answerWords.length).toBeLessThanOrEqual(3)
          const answerH = new Set(answerWords.map((t) => t.h))
          expect(words.filter((t) => answerH.has(t.h)).map((t) => t.h).sort()).toEqual(answerWords.map((t) => t.h).sort())
          // Exactly the line's marks, all of them in the answer.
          expect(count(marks.map((t) => t.h))).toEqual(count(s.answer.filter((t) => t.p === '').map((t) => t.h)))
          const line = s.lineId ? lines.get(s.lineId) : undefined
          if (line?.segs) {
            expect(s.answer.map((t) => t.h).join('')).toBe(line.segs.map((t) => t.h).join(''))
            if (marks.length) withMarks++
          }
          expect(gradeStep(s, { placed: s.answer }).correct).toBe(true)
          // Punctuation is part of the answer: leaving it out or putting it elsewhere is wrong.
          if (marks.length) {
            expect(gradeStep(s, { placed: answerWords }).correct).toBe(false)
            expect(gradeStep(s, { placed: [...marks, ...answerWords] }).correct).toBe(false)
          }
        }
    expect(withMarks).toBeGreaterThan(0)
  })

  it('skips segs-based types for lines without segs or with practice:false', () => {
    const lesson = bigLesson()
    lesson.dialogues[0].lines.forEach((l, i) => { if (i < 12) l.practice = false; else delete l.segs })
    const plan = buildPlan(lesson, ctx(1, { maxExercises: 999 }))
    expect(plan.some((s) => s.type === 'cloze' || s.type === 'word-order')).toBe(false)
    for (const s of plan) if (s.type === 'listen-pick' || s.type === 'translate-choice') expect(['d1-13', 'd1-14']).toContain(s.lineId)
  })

  it('a single-line lesson has no distractor lines: no listen-pick or translate-choice', () => {
    const lesson = clone(base)
    lesson.dialogues[0].lines = lesson.dialogues[0].lines.slice(0, 1)
    const t = types(buildPlan(lesson, ctx(1)))
    expect(t).not.toContain('listen-pick')
    expect(t).not.toContain('translate-choice')
  })

  it('two lines with identical hanzi give each other no distractor', () => {
    const lesson = bigLesson()
    lesson.dialogues[0].lines = [line('d1-1', [seg('好', 'hǎo')], { english: 'a' }), line('d1-2', [seg('好', 'hǎo')], { english: 'b' })]
    const t = types(buildPlan(lesson, ctx(1)))
    expect(t).not.toContain('listen-pick')
  })

  it('long sentences (over 12 tiles) and one-tile sentences get no word-order', () => {
    const lesson = bigLesson()
    const many = Array.from({ length: 13 }, (_, i) => seg(`字${i}`, `zi${i}`))
    lesson.dialogues[0].lines = [line('d1-1', many), line('d1-2', [seg('好', 'hǎo'), punct('！')]), line('d1-3', [seg('不', 'bù'), seg('錯', 'cuò')])]
    for (const s of buildPlan(lesson, ctx(1, { maxExercises: 999 }))) if (s.type === 'word-order') expect(s.lineId).toBe('d1-3')
  })

  it('punctuation-only segments are answer tiles (never distractors) and never blanks', () => {
    const lesson = bigLesson()
    lesson.dialogues[0].lines = [
      line('d1-1', [seg('你', 'nǐ'), punct('，'), seg('好', 'hǎo', 'b4-5-1'), punct('！')]),
      line('d1-2', [seg('我', 'wǒ'), seg('很', 'hěn'), seg('好', 'hǎo', 'b4-5-1'), punct('。')]),
      line('d1-3', [seg('他', 'tā'), seg('也', 'yě'), punct('、'), seg('來', 'lái')]),
    ]
    for (let seed = 1; seed < 6; seed++)
      for (const s of buildPlan(lesson, ctx(seed, { maxExercises: 999 }))) {
        // Marks are tiles of the answer (placed like words) and never a distractor word.
        if (s.type === 'word-order') {
          expect(s.answer.every((t) => (t.p === '') === /^[，。！、]$/.test(t.h))).toBe(true)
          expect(s.bank.every((t) => (t.p === '') === /^[，。！、]$/.test(t.h))).toBe(true)
          expect(s.bank.filter((t) => t.p === '').length).toBe(s.answer.filter((t) => t.p === '').length)
        }
        if (s.type === 'cloze') expect(s.options.some((o) => /[，。！、]/.test(o))).toBe(false)
      }
  })

  it('who-said asks for the speaker with one right answer; skipped with one speaker', () => {
    const plan = buildPlan(bigLesson(), ctx(1, { maxExercises: 999 }))
    const who = plan.filter((s) => s.type === 'comprehension' && s.id.startsWith('comprehension:who-'))
    expect(who.length).toBeGreaterThan(0)
    for (const s of who) {
      if (s.type !== 'comprehension') continue
      const n = Number(s.lineRefs![0].split('-')[1])
      expect(s.options).toHaveLength(2)
      expect(s.options[s.answerIndex]).toBe(n % 2 ? 'Xiao Mei' : 'Dawei')
    }
    const solo = bigLesson()
    solo.dialogues[0].speakers = { A: solo.dialogues[0].speakers.A }
    expect(buildPlan(solo, ctx(1, { maxExercises: 999 })).some((s) => s.type === 'comprehension')).toBe(false)
  })

  it('who-said skips lines two speakers both say', () => {
    const lesson = bigLesson()
    lesson.dialogues[0].lines = [line('d1-1', [seg('好', 'hǎo')], { speaker: 'A' }), line('d1-2', [seg('好', 'hǎo')], { speaker: 'B' })]
    expect(buildPlan(lesson, ctx(1)).some((s) => s.type === 'comprehension')).toBe(false)
  })

  it('authored comprehension comes first and generated who-said tops up to two', () => {
    const lesson = bigLesson()
    lesson.steps = [clone(base.steps!.find((s) => s.type === 'comprehension')!)]
    const comps = buildPlan(lesson, ctx(1, { maxExercises: 999 })).filter((s) => s.type === 'comprehension')
    expect(comps).toHaveLength(2)
    expect(comps[0].id).toBe('comprehension:d1-q1')
  })

  it('generates grammar drills from examples with segs; the blank is a chunk of the pattern', () => {
    const plan = buildPlan(base, ctx(1, { maxExercises: 999 }))
    const g = plan.filter((s) => s.phase === 'grammar')
    expect(g[0].type).toBe('intro-grammar')
    const gc = g.find((s) => s.type === 'cloze' && s.id.startsWith('cloze:g1-ex')) as Extract<PlanStep, { type: 'cloze' }>
    expect(gc).toBeTruthy()
    expect(['不管', '都']).toContain(gc.segs[gc.blank].h)
    expect(gc.lineId).toBe('d1-2')
    expect(g.some((s) => s.type === 'word-order' && s.id.startsWith('word-order:g1-ex'))).toBe(true)
  })

  it('a grammar example without segs or lineRef produces only the intro card', () => {
    const lesson = clone(base)
    lesson.steps = []
    delete lesson.grammar[0].examples[0].lineRef
    const g = buildPlan(lesson, ctx(1)).filter((s) => s.phase === 'grammar')
    expect(types(g)).toEqual(['intro-grammar'])
  })

  it('authored grammar steps that match no note are kept at the end of the grammar block', () => {
    const lesson = clone(base)
    lesson.steps = [{ ...clone(base.steps![0]), id: 'cloze:zzz', phase: 'grammar' } as AuthoredStep]
    const g = buildPlan(lesson, ctx(1)).filter((s) => s.phase === 'grammar')
    expect(g[g.length - 1].id).toBe('cloze:zzz')
  })

  it('generated ids never collide with authored ids', () => {
    const lesson = clone(base)
    lesson.steps![0] = { ...lesson.steps![0], id: 'cloze:g1-ex0' } as AuthoredStep
    const plan = buildPlan(lesson, ctx(1))
    expect(new Set(plan.map((s) => s.id)).size).toBe(plan.length)
    expect(plan.filter((s) => s.id === 'cloze:g1-ex0')).toHaveLength(1)
  })
})

describe('buildPlan: speak block', () => {
  it('picks the shortest practice-able lines of 2-8 syllables, shortest first', () => {
    const lesson = bigLesson()
    const lens = [9, 3, 2, 5, 1, 4]
    lesson.dialogues[0].lines = lens.map((n, i) => line(`d1-${i + 1}`, [seg('字'.repeat(n), 'x')], i === 3 ? { practice: false } : {}))
    const sp = buildPlan(lesson, ctx(1)).filter((s) => s.type === 'speak-line')
    expect(sp.map((s) => (s.type === 'speak-line' ? s.hanzi.length : 0))).toEqual([2, 3, 4])
  })

  it('respects speakLines', () => {
    expect(buildPlan({ ...bigLesson(), generate: { speakLines: 1 } }, ctx(1)).filter((s) => s.type === 'speak-line')).toHaveLength(1)
    expect(buildPlan({ ...bigLesson(), generate: { speakLines: 0 } }, ctx(1)).some((s) => s.type === 'speak-line')).toBe(false)
  })

  it('carries audio, tts and pinyin from the line', () => {
    const lesson = clone(base)
    lesson.dialogues[0].lines[0].tts = '你喜歡逛夜市嗎'
    const s = buildPlan(lesson, ctx(1)).find((x) => x.type === 'speak-line' && x.lineId === 'd1-1')
    expect(s).toMatchObject({ tts: '你喜歡逛夜市嗎', audio: { track: 'text' }, pinyin: 'Nǐ xǐhuān guàng yèshì ma?' })
  })
})

describe('buildPlan: shaping', () => {
  it('trims generated exercises to maxExercises but keeps authored ones', () => {
    const lesson = bigLesson()
    lesson.steps = clone(base.steps!)
    expect(exercises(buildPlan(lesson, ctx(1, { maxExercises: 999 }))).length).toBeGreaterThan(30)
    const plan = buildPlan(lesson, ctx(1, { maxExercises: 20 }))
    expect(exercises(plan).length).toBe(20)
    for (const a of lesson.steps) expect(plan.some((s) => s.id === a.id)).toBe(true)
    expect(plan.filter((s) => s.type === 'speak-line')).toHaveLength(3)
  })

  it('keeps authored steps even when they alone exceed the cap', () => {
    const lesson = clone(base)
    const plan = buildPlan(lesson, ctx(1, { maxExercises: 1 }))
    for (const a of lesson.steps!) expect(plan.some((s) => s.id === a.id)).toBe(true)
  })

  it('maxExercises comes from lesson.generate unless ctx overrides it', () => {
    const lesson = { ...bigLesson(), generate: { maxExercises: 12 } }
    expect(exercises(buildPlan(lesson, ctx(1))).length).toBe(12)
    expect(exercises(buildPlan(lesson, ctx(1, { maxExercises: 15 }))).length).toBe(15)
  })

  it('default cap is 36', () => {
    expect(exercises(buildPlan(bigLesson(), ctx(1))).length).toBeLessThanOrEqual(36)
  })

  it('no two consecutive exercises of one type, except vocab-choice and speak-line runs', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const plan = buildPlan(bigLesson(), ctx(seed))
      for (let i = 1; i < plan.length; i++)
        if (plan[i].type === plan[i - 1].type && !TEACH.includes(plan[i].type) && plan[i].type !== 'vocab-choice' && plan[i].type !== 'speak-line')
          throw new Error(`seed ${seed}: ${plan[i].type} twice at ${i}: ${types(plan).join(',')}`)
    }
    // Builds 20 full plans (about 5-6 s on a busy machine), so the default 5 s limit is too tight.
  }, 30_000)

  it('never puts an exercise before its intro card', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const seen = new Set<string>()
      for (const s of buildPlan(metaOnly(), ctx(seed))) {
        if (s.type === 'intro-vocab') s.wordIds.forEach((w) => seen.add(w))
        if (s.type === 'vocab-choice') expect(seen.has(s.wordId)).toBe(true)
        if (s.type === 'match-pairs') for (const p of s.pairs) expect(seen.has(p.id)).toBe(true)
      }
    }
  })

  it('does not leave 7 silent exercises in a row in the dialogue block', () => {
    const plan = buildPlan(bigLesson(), ctx(3, { maxExercises: 999 }))
    const silent = (s: PlanStep) => !TEACH.includes(s.type) && s.type !== 'listen-pick' && s.type !== 'speak-line'
      && !(s.type === 'word-order' && 'audio' in s.prompt)
    let run = 0
    for (const s of plan.filter((x) => x.phase === 'dialogue')) {
      run = silent(s) ? run + 1 : 0
      expect(run).toBeLessThanOrEqual(6)
    }
  })
})

describe('reshuffle', () => {
  const plan = buildPlan(bigLesson(), ctx(1, { maxExercises: 999 }))
  const rng = mulberry32(hashSeed('r'))

  it('keeps the answer and the option set', () => {
    for (const s of exercises(plan)) {
      const r = reshuffle(s, rng)
      expect(r).not.toBe(s)
      expect(r.id).toBe(s.id)
      expect(r.attempt).toBe(s.attempt)
      if (s.type === 'vocab-choice' && r.type === 'vocab-choice') {
        expect([...r.options].sort()).toEqual([...s.options].sort())
        expect(r.answer).toBe(s.answer)
        expect(r.options).not.toEqual(s.options)
      }
      if (s.type === 'listen-pick' && r.type === 'listen-pick') {
        expect(r.options[r.answerIndex]).toBe(s.options[s.answerIndex])
        expect(r.options).not.toEqual(s.options)
      }
      if (s.type === 'comprehension' && r.type === 'comprehension') expect(r.options[r.answerIndex]).toBe(s.options[s.answerIndex])
      if (s.type === 'word-order' && r.type === 'word-order') {
        expect(r.answer).toEqual(s.answer)
        expect(r.bank.map((t) => t.h).sort()).toEqual(s.bank.map((t) => t.h).sort())
        expect(r.bank).not.toEqual(s.bank)
      }
      if (s.type === 'cloze' && r.type === 'cloze') expect([...r.options].sort()).toEqual([...s.options].sort())
    }
  })

  it('does not mutate its input and is deterministic', () => {
    const s = exercises(plan).find((x) => x.type === 'vocab-choice')!
    const before = JSON.stringify(s)
    const a = reshuffle(s, mulberry32(9)), b = reshuffle(s, mulberry32(9))
    expect(JSON.stringify(s)).toBe(before)
    expect(a).toEqual(b)
  })

  it('a reshuffled listen-pick still grades its answer correct', () => {
    const s = exercises(plan).find((x) => x.type === 'listen-pick')
    if (s?.type !== 'listen-pick') throw new Error('no listen-pick')
    const r = reshuffle(s, mulberry32(3))
    if (r.type !== 'listen-pick') throw new Error('type changed')
    expect(gradeStep(r, { index: r.answerIndex }).correct).toBe(true)
  })

  it('leaves speak steps as they are', () => {
    const sp = exercises(plan).find((x) => x.type === 'speak-line')!
    expect(reshuffle(sp, rng)).toEqual(sp)
  })
})

describe('buildPlan: trim keeps each type', () => {
  const real = lesson45 as unknown as LessonFile
  const count = (p: PlanStep[], t: string, audio?: boolean) =>
    p.filter((s) => s.type === t && (audio === undefined || (s.type === 'word-order' && ('audio' in s.prompt) === audio))).length

  it('4-5 at the default cap still has listening and comprehension', () => {
    for (const seed of [1, 2, 3, 4]) {
      const full = buildPlan(real, ctx(seed, { maxExercises: 999 }))
      const plan = buildPlan(real, ctx(seed))
      expect(exercises(plan).length).toBe(36)
      for (const [t, floor] of [['listen-pick', 2], ['comprehension', 2], ['translate-choice', 1], ['match-pairs', 1], ['cloze', 2], ['word-order', 2]] as const) {
        expect(count(plan, t), `${t} seed ${seed}`).toBeGreaterThanOrEqual(Math.min(floor, count(full, t)))
      }
      expect(count(plan, 'word-order', true)).toBe(Math.min(1, count(full, 'word-order', true)))
      expect(count(plan, 'vocab-choice')).toBeLessThan(count(full, 'vocab-choice'))
      expect(plan.filter((s) => s.type === 'intro-vocab' || s.type === 'dialogue').length).toBe(full.filter((s) => s.type === 'intro-vocab' || s.type === 'dialogue').length)
    }
  })

  it('is deterministic when trimming', () => {
    expect(buildPlan(real, ctx(7))).toEqual(buildPlan(real, ctx(7)))
  })

  it('floors survive a hard trim on a synthetic lesson', () => {
    const lesson = bigLesson()
    const full = buildPlan(lesson, ctx(1, { maxExercises: 999 }))
    const plan = buildPlan(lesson, ctx(1, { maxExercises: 16 }))
    for (const t of ['listen-pick', 'comprehension', 'cloze', 'word-order', 'translate-choice']) {
      expect(count(plan, t), t).toBeGreaterThanOrEqual(Math.min(count(full, t), t === 'translate-choice' ? 1 : 2))
    }
  })

  it('never asks who said a narrator line or offers the Narrator', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      for (const s of buildPlan(real, ctx(seed, { maxExercises: 999 }))) {
        if (s.type !== 'comprehension') continue
        expect(s.options).not.toContain('Narrator')
        const d = real.dialogues.find((x) => x.id === s.dialogueId)!
        for (const r of s.lineRefs ?? []) expect(d.lines.find((l) => l.id === r)!.practice).not.toBe(false)
      }
    }
  })
})
