import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WORDS } from '../vocab'
import { FREE_MAX_ORDERS, freeOrders, freeProblems, freeTileGroups } from './freeOrder'
import { buildWordOrderStep } from './generate'
import { gradeStep, gradeWordOrder } from './grade'
import { mulberry32 } from './rng'
import type { ExerciseStep } from './steps'
import type { FreeGroup, LessonFile, Seg } from './types'

type WO = Extract<ExerciseStep, { type: 'word-order' }>
const t = (h: string): Seg => ({ h, p: /^[，。？！、]$/.test(h) ? '' : h })
const seq = (...hs: string[]) => hs.map(t)
const lesson = { id: '9-9', book: 9, lesson: 9, dialogues: [], grammar: [] } as unknown as LessonFile
const dc = () => ({ rng: mulberry32(7), pool: WORDS })
/** A word-order step for these segs, the English prompt unless `audio`. */
const step = (segs: Seg[], free: FreeGroup[] | undefined, audio = false): WO =>
  buildWordOrderStep('wo', 'dialogue', dc(), lesson, segs, audio ? { audio: { track: 'text', start: 0, end: 1 } } : { english: 'x' }, 'd1-1', free)!
const grade = (s: WO, ...hs: string[]) => gradeStep(s, { placed: seq(...hs) })

describe('freeProblems', () => {
  it('accepts groups of in-bound, non-overlapping ranges', () => {
    expect(freeProblems(5, [{ items: [[0, 2], [3, 4]] }])).toEqual([])
    expect(freeProblems(9, [{ items: [[0, 1], [2, 3]] }, { items: [[4, 5], [6, 8]] }])).toEqual([])
  })
  it('rejects too few items, empty or out-of-bound ranges, overlaps (also across groups) and bad shapes', () => {
    expect(freeProblems(5, [{ items: [[0, 2]] }]).join()).toMatch(/at least 2 items/)
    expect(freeProblems(5, [{ items: [] }]).join()).toMatch(/at least 2 items/)
    expect(freeProblems(5, [{ items: [[0, 0], [1, 2]] }]).join()).toMatch(/bad range/)
    expect(freeProblems(5, [{ items: [[2, 1], [3, 4]] }]).join()).toMatch(/bad range/)
    expect(freeProblems(5, [{ items: [[0, 1], [3, 6]] }]).join()).toMatch(/bad range/)
    expect(freeProblems(5, [{ items: [[-1, 1], [3, 4]] }]).join()).toMatch(/bad range/)
    expect(freeProblems(5, [{ items: [[0, 1.5], [3, 4]] }]).join()).toMatch(/bad range/)
    expect(freeProblems(5, [{ items: [[0, 2], [1, 3]] }]).join()).toMatch(/overlaps/)
    expect(freeProblems(6, [{ items: [[0, 1], [2, 3]] }, { items: [[2, 3], [4, 5]] }]).join()).toMatch(/overlaps/)
    expect(freeProblems(20, [{ items: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7]] }]).join()).toMatch(/at most 6/)
    expect(freeProblems(5, { items: [] })).toEqual(['expected a list of groups'])
  })
})

describe('freeOrders', () => {
  it('permutes the items of each group over their places and keeps everything else', () => {
    const orders = freeOrders(['唱歌', '、', '聽音樂', '和', '跳舞'], [{ items: [[0, 1], [2, 3], [4, 5]] }]).map((o) => o.join(''))
    expect(orders).toHaveLength(6)
    expect(new Set(orders)).toEqual(new Set(['唱歌、聽音樂和跳舞', '唱歌、跳舞和聽音樂', '聽音樂、唱歌和跳舞', '聽音樂、跳舞和唱歌', '跳舞、唱歌和聽音樂', '跳舞、聽音樂和唱歌']))
  })
  it('items of different lengths swap whole', () => {
    expect(freeOrders(['我', '哥哥', '和', '我'], [{ items: [[0, 2], [3, 4]] }]).map((o) => o.join('|'))).toEqual(['我|和|我|哥哥', '我|哥哥|和|我'])
  })
  it('combines several groups, and stops at FREE_MAX_ORDERS', () => {
    expect(freeOrders(['a', 'b', 'c', 'd', 'e'], [{ items: [[0, 1], [1, 2]] }, { items: [[3, 4], [4, 5]] }])).toHaveLength(4)
    const many = Array.from({ length: 12 }, (_, i) => String(i))
    const free = [{ items: [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6]] as [number, number][] }, { items: [[6, 7], [7, 8], [8, 9]] as [number, number][] }]
    expect(freeOrders(many, free)).toHaveLength(FREE_MAX_ORDERS)
  })
  it('without groups, or with broken ones, only the given order', () => {
    expect(freeOrders(['a', 'b'], undefined)).toEqual([['a', 'b']])
    expect(freeOrders(['a', 'b'], [{ items: [[0, 1], [1, 3]] }])).toEqual([['a', 'b']])
  })
})

describe('freeTileGroups: seg ranges onto the answer tiles', () => {
  it('follows tiles merged from spaced names and drops a dropped space', () => {
    // Gloria, space, Lee -> one tile; 和; 我
    expect(freeTileGroups([{ items: [[0, 3], [4, 5]] }], [0, 0, 0, 1, 2])).toEqual([{ items: [[0, 1], [2, 3]] }])
  })
  it('leaves out a group whose items would share a tile', () => {
    expect(freeTileGroups([{ items: [[0, 1], [1, 2]] }], [0, 0, 1])).toEqual([])
  })
})

describe('grading with free groups', () => {
  const brother = seq('我', '哥哥', '和', '我', '去', '了', '。')
  const free: FreeGroup[] = [{ items: [[0, 2], [3, 4]] }]

  it('我哥哥和我 = 我和我哥哥', () => {
    const s = step(brother, free)
    expect(s.free).toEqual(free)
    expect(grade(s, '我', '哥哥', '和', '我', '去', '了', '。')).toEqual({ correct: true, expected: '我哥哥和我去了。' })
    // An accepted order is simply right: no "almost", no near miss.
    expect(grade(s, '我', '和', '我', '哥哥', '去', '了', '。')).toEqual({ correct: true, expected: '我哥哥和我去了。' })
  })

  it('a list of three: any order of the items, with 、 and 和 fixed', () => {
    const segs = seq('我', '喜歡', '唱歌', '、', '聽', '音樂', '和', '跳舞', '。')
    const s = step(segs, [{ items: [[2, 3], [4, 6], [7, 8]] }])
    expect(grade(s, '我', '喜歡', '跳舞', '、', '唱歌', '和', '聽', '音樂', '。').correct).toBe(true)
    expect(grade(s, '我', '喜歡', '聽', '音樂', '、', '跳舞', '和', '唱歌', '。').correct).toBe(true)
    // The marks stay where they are: 和 first and 、 last is wrong (but nearly right).
    const v = grade(s, '我', '喜歡', '唱歌', '和', '聽', '音樂', '、', '跳舞', '。')
    expect(v.correct).toBe(false)
    expect(v.almost).toBeDefined()
    // Splitting an item (聽 … 音樂) is wrong.
    expect(grade(s, '我', '喜歡', '聽', '唱歌', '、', '音樂', '和', '跳舞', '。').correct).toBe(false)
  })

  it('還是 questions', () => {
    const s = step(seq('你', '喜歡', '春天', '還是', '夏天', '？'), [{ items: [[2, 3], [4, 5]] }])
    expect(grade(s, '你', '喜歡', '夏天', '還是', '春天', '？').correct).toBe(true)
    expect(grade(s, '春天', '喜歡', '你', '還是', '夏天', '？').correct).toBe(false)
  })

  it('a fixed line still rejects the swap, which earns the second chance ("shuffled") and is not right', () => {
    const s = step(seq('我', '常常', '跟', '我', '弟弟', '一起', '運動', '。'), undefined)
    expect(s.free).toBeUndefined()
    const v = grade(s, '我', '弟弟', '常常', '跟', '我', '一起', '運動', '。')
    expect(v.correct).toBe(false)
    expect(v.nearMiss).toBe(true)
    expect(v.almost).toBeDefined()
  })

  it('the audio prompt ("in the order you heard them") stays strict: no free groups on the step', () => {
    const s = step(brother, free, true)
    expect(s.free).toBeUndefined()
    const v = grade(s, '我', '和', '我', '哥哥', '去', '了', '。')
    expect(v.correct).toBe(false)
    expect(v.almost).toBeDefined()
  })

  it('an accepted order with only its punctuation wrong is punctOnly; one tile off an accepted order is "almost"', () => {
    const s = step(brother, free)
    expect(grade(s, '我', '和', '我', '哥哥', '去', '了').punctOnly).toBe(true)
    const v = gradeWordOrder(s, seq('我', '和', '我', '哥哥', '了', '去', '。'))
    expect(v).toMatchObject({ correct: false, almost: 'order' })
  })
})

describe('every free group in the lessons', () => {
  const dir = resolve(__dirname, '../../../public/lessons')
  const lessons = readdirSync(dir).filter((f) => /^\d+-\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as LessonFile)
  const found: { where: string; lesson: LessonFile; segs: Seg[]; free: FreeGroup[] }[] = []
  for (const l of lessons) {
    for (const d of l.dialogues) for (const line of d.lines) if (line.free) found.push({ where: `${l.id} ${line.id}`, lesson: l, segs: line.segs!, free: line.free })
    for (const g of l.grammar) g.examples.forEach((e, i) => { if (e.free) found.push({ where: `${l.id} ${g.id}#${i}`, lesson: l, segs: e.segs!, free: e.free }) })
  }

  it('there are some (the decisions were applied)', () => expect(found.length).toBeGreaterThan(20))

  it('every group reaches its question, every allowed order is right, and the audio question has none', () => {
    for (const f of found) {
      const s = buildWordOrderStep('wo', 'dialogue', dc(), f.lesson, f.segs, { english: 'x' }, undefined, f.free)
      expect(s, f.where).not.toBeNull()
      expect(s!.free?.length, f.where).toBe(f.free.length)
      for (const order of freeOrders(s!.answer, s!.free)) expect(gradeWordOrder(s!, order).correct, f.where).toBe(true)
      expect(buildWordOrderStep('wo', 'dialogue', dc(), f.lesson, f.segs, { audio: { track: 'text', start: 0, end: 1 } }, undefined, f.free)!.free, f.where).toBeUndefined()
    }
  })
})
