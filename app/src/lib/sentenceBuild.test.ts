import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, today } from './db'
import type { LessonFile } from './lesson/types'
import { BUILD_PREFIX, BUILD_SESSION, buildHistory, buildSession, finishBuild, pickLessonIds, type BuildDeps } from './sentenceBuild'
import { HISTORY_KEY, loadHistory } from './sentences'
import type { Word } from './vocab'

const store = new Map<string, string>()
Object.assign(globalThis, {
  window: new EventTarget(),
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) } },
})

function seeded(seed: number) {
  let s = seed
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296 }
}

const WORDS = ['我', '你', '他', '们', '好', '吗', '是', '学', '生', '老', '师'].map((h, i): Word => ({ id: `b9-9-${i}`, book: 9, lesson: 9, order: i, hanzi: h, pinyin: 'x', english: 'x' }))

/** A lesson of `n` lines; each has four word chunks (and a full stop), so it can be a word-order question. */
function lesson(id: string, n: number, withSegs = true): LessonFile {
  const [book, lessonNo] = id.split('-').map(Number)
  return {
    schema: 1, id, book, lesson: lessonNo,
    dialogues: [{
      id: 'd1', speakers: { A: { name: { zh: '甲', pinyin: 'jia', en: 'A' }, side: 'left' } },
      lines: Array.from({ length: n }, (_, i) => {
        const segs = ['我们', `第${i}`, '很好', '学生'].map((h, k) => ({ h, p: `p${k}` }))
        return {
          id: `l${i}`, speaker: 'A', hanzi: `${id}号${i}我们很好学生`, pinyin: 'x', english: `Sentence ${id} ${i}`,
          ...(withSegs ? { segs: [...segs, { h: '。', p: '' }] } : {}),
        }
      }),
    }],
  } as unknown as LessonFile
}
const lessons = new Map(['1-1', '1-2', '1-3', '2-1', '2-2', '2-3', '2-4', '3-1'].map((id) => [id, lesson(id, 4)]))
const deps = (active: string[], over: Partial<BuildDeps> = {}): BuildDeps => ({
  activeLessons: active, words: WORDS, rng: seeded(7),
  loadIndex: async () => [...lessons.keys()].map((id) => ({ id })),
  loadLesson: async (id: string) => lessons.get(id) ?? null,
  history: {}, ...over,
})

describe('pickLessonIds', () => {
  it('takes the newest lessons first and a few older ones, only those that exist', () => {
    const r = pickLessonIds(['1-1', '1-2', '2-1', '2-2', '2-3', '2-4', '3-1', '9-9'], new Set(lessons.keys()), seeded(1))
    expect(r.recent).toEqual(['3-1', '2-4', '2-3'])
    expect(r.older.length).toBe(3)
    expect(r.older.every((id) => !r.recent.includes(id) && id !== '9-9')).toBe(true)
  })
})

describe('buildSession', () => {
  it('returns word-order questions with the line English, no repeats, and the punctuation as part of the answer', async () => {
    const out = await buildSession(deps(['2-1', '2-2', '2-3', '3-1']))
    expect(out.length).toBe(BUILD_SESSION)
    expect(new Set(out.map((o) => o.key)).size).toBe(out.length)
    expect(new Set(out.map((o) => o.line.hanzi)).size).toBe(out.length)
    for (const o of out) {
      expect(o.step.type).toBe('word-order')
      expect('english' in o.step.prompt && o.step.prompt.english).toBe(o.line.english)
      expect(o.step.answer.map((s) => s.h)).toEqual(['我们', o.step.answer[1].h, '很好', '学生', '。'])
      expect(o.step.bank.length).toBeGreaterThan(o.step.answer.length)
    }
  })

  it('uses only ticked lessons and mixes the newest with older ones', async () => {
    const active = ['1-1', '1-2', '2-1', '2-2', '2-3', '2-4']
    const out = await buildSession(deps(active))
    expect(out.every((o) => active.includes(o.lessonId))).toBe(true)
    expect(out.some((o) => ['2-4', '2-3', '2-2'].includes(o.lessonId))).toBe(true)
    expect(out.some((o) => ['1-1', '1-2', '2-1'].includes(o.lessonId))).toBe(true)
  })

  it('leaves out sentences already offered and gives fewer when the lessons run out', async () => {
    const first = await buildSession(deps(['3-1']))
    expect(first.length).toBe(4)
    expect(await buildSession(deps(['3-1'], { exclude: new Set(first.map((f) => f.key)) }))).toEqual([])
  })

  it('is empty with no ticked lessons, no lesson file, or lines without segments', async () => {
    expect(await buildSession(deps([]))).toEqual([])
    expect(await buildSession(deps(['7-7']))).toEqual([])
    const bare = lesson('4-1', 3, false)
    expect(await buildSession(deps(['4-1'], { loadIndex: async () => [{ id: '4-1' }], loadLesson: async () => bare }))).toEqual([])
  })

  it('never throws when a lesson or the index fails to load', async () => {
    const out = await buildSession(deps(['2-1', '3-1'], { loadLesson: async (id: string) => { if (id === '2-1') throw new Error('offline'); return lessons.get(id) ?? null } }))
    expect(out.length).toBeGreaterThan(0)
    expect(out.every((o) => o.lessonId === '3-1')).toBe(true)
    expect(await buildSession(deps(['2-1'], { loadIndex: async () => { throw new Error('x') } }))).toEqual([])
  })

  it('offers sentences not practised lately before one just done', async () => {
    const history = { [`${BUILD_PREFIX}3-1:l0`]: { t: Date.now(), ok: 1, n: 1, d: today() } }
    const out = await buildSession(deps(['3-1'], { history, size: 3 }))
    expect(out.map((o) => o.key)).not.toContain('3-1:l0')
  })
})

describe('buildHistory', () => {
  it("keeps only this drill's entries, without the prefix", () => {
    const e = { t: 1, ok: 1, n: 1 }
    expect(buildHistory({ '1-1:a': e, [`${BUILD_PREFIX}1-1:b`]: e })).toEqual({ '1-1:b': e })
  })
})

describe('finishBuild', () => {
  const now = new Date(2026, 10, 7, 12)
  beforeEach(async () => { await db.days.clear(); localStorage.removeItem(HISTORY_KEY) })

  it('records the answer, the history, and XP under the sentence lesson', async () => {
    expect(await finishBuild({ key: '2-3:l1', lessonId: '2-3' }, true, now)).toBe(3)
    const day = (await db.days.get(today(now)))!
    expect(day.answers.lesson).toBe(1)
    expect(day.xpByLesson).toEqual({ '2-3': 3 })
    expect(Object.keys(loadHistory())).toEqual([`${BUILD_PREFIX}2-3:l1`])
  })

  it('pays a sentence once a day and nothing for a miss, but still counts the answer', async () => {
    await finishBuild({ key: '2-3:l1', lessonId: '2-3' }, true, now)
    expect(await finishBuild({ key: '2-3:l1', lessonId: '2-3' }, true, now)).toBe(0)
    expect(await finishBuild({ key: '2-3:l2', lessonId: '2-3' }, false, now)).toBe(0)
    const day = (await db.days.get(today(now)))!
    expect(day.answers.lesson).toBe(3)
    expect(day.xpByLesson).toEqual({ '2-3': 3 })
  })
})
