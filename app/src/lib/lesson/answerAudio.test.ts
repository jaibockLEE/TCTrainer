import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../audio', () => ({ playWord: vi.fn(async () => {}), stopAudio: vi.fn() }))
vi.mock('../settings', () => ({ getSettings: () => ({ speakCorrect: true }), subscribeSettings: () => () => {} }))
vi.mock('../vocab', () => ({ WORDS_BY_ID: new Map([['w1', { id: 'w1' }]]) }))

import { playWord } from '../audio'
import { answerSpeech, replayAnswer, SPEAK_AFTER_SFX_MS, speakAnswer, speakWordAfterSfx } from './answerAudio'
import type { ClipPlayer } from './clips'
import type { ExerciseStep } from './steps'
import type { LessonFile } from './types'
import { SOUNDS } from '../sfx'

const clip = { track: 't', start: 1, end: 2 }
const clip2 = { track: 't', start: 3, end: 4 }
const lesson = {
  dialogues: [
    { id: 'd0', lines: [{ id: 'l1', audio: clip, tts: 'line tts' }, { id: 'l2' }] },
    { id: 'd', lines: [
      { id: 'c1', hanzi: '一', audio: clip }, { id: 'c2', hanzi: '二', audio: clip2, tts: '二 tts' }, { id: 'c3', hanzi: '三' },
      { id: 'c4', hanzi: '四' }, { id: 'c5', hanzi: '五' },
    ] },
  ],
} as unknown as LessonFile
const base = { id: 'x', phase: 'vocab', attempt: 0 }
const seg = (h: string) => ({ h, p: '' })
const word = { id: 'w1' } as never
const getWord = (id: string) => (id === 'w1' ? word : undefined)
const comp = (lineRefs?: string[]) => ({ ...base, type: 'comprehension', dialogueId: 'd', question: '', options: [], answerIndex: 0, ...(lineRefs ? { lineRefs } : {}) })

const steps = {
  vocabText: { ...base, type: 'vocab-choice', wordId: 'w1', mode: 'hanzi-meaning', options: ['a'], answer: 'a' },
  vocabPinyin: { ...base, type: 'vocab-choice', wordId: 'w1', mode: 'hanzi-pinyin', options: ['a'], answer: 'a', pick: 'tiles' },
  vocabMeaningHanzi: { ...base, type: 'vocab-choice', wordId: 'w1', mode: 'meaning-hanzi', options: ['a'], answer: 'a' },
  vocabAudio: { ...base, type: 'vocab-choice', wordId: 'w1', mode: 'audio-hanzi', options: ['a'], answer: 'a' },
  cloze: { ...base, type: 'cloze', lineId: 'l1', segs: [seg('你'), seg('好')], blank: 1, options: [], english: '' },
  clozeNoLine: { ...base, type: 'cloze', segs: [seg('你'), seg('好')], blank: 1, options: [], english: '', tts: 'own' },
  order: { ...base, type: 'word-order', lineId: 'l1', prompt: { english: 'hi' }, answer: [seg('你'), seg('好')], bank: [] },
  orderNoClip: { ...base, type: 'word-order', lineId: 'l2', prompt: { english: 'hi' }, answer: [seg('你'), seg('好')], bank: [] },
  orderAudio: { ...base, type: 'word-order', prompt: { audio: clip2, tts: 'heard' }, answer: [seg('你'), seg('好')], bank: [] },
  translate: { ...base, type: 'translate-choice', lineId: 'l1', hanzi: '你好', pinyin: '', options: [], answer: '' },
  listen: { ...base, type: 'listen-pick', lineId: 'l1', ask: 'line', options: [], answerIndex: 0 },
  listenTranslation: { ...base, type: 'listen-pick', lineId: 'l1', ask: 'translation', options: [], answerIndex: 0 },
  listenNoLine: { ...base, type: 'listen-pick', lineId: 'gone', ask: 'line', options: [{ hanzi: '好', pinyin: '', english: '' }], answerIndex: 0 },
  comp: comp(['c4', 'c2']),
  compMany: comp(['c5', 'c4', 'c3', 'c2', 'c1']),
  compNoRefs: comp(),
  compBadRefs: comp(['nope']),
  speak: { ...base, type: 'speak-line', lineId: 'l1', hanzi: '', pinyin: '', english: '' },
  pairs: { ...base, type: 'match-pairs', pairs: [], rightKind: 'english' },
} as unknown as Record<string, ExerciseStep>

describe('answerSpeech', () => {
  it('says the word for vocab in every mode, also when the question was its audio', () => {
    for (const k of ['vocabText', 'vocabPinyin', 'vocabMeaningHanzi', 'vocabAudio']) expect(answerSpeech(steps[k], lesson)).toEqual({ kind: 'word', wordId: 'w1' })
  })
  it('says the line for cloze, word-order, translate-choice, listen-pick and speak-line, preferring the lesson clip', () => {
    expect(answerSpeech(steps.cloze, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
    expect(answerSpeech(steps.clozeNoLine, lesson)).toEqual({ kind: 'line', ref: undefined, text: 'own' })
    expect(answerSpeech(steps.order, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
    expect(answerSpeech(steps.orderNoClip, lesson)).toEqual({ kind: 'line', ref: undefined, text: '你好' })
    expect(answerSpeech(steps.orderAudio, lesson)).toEqual({ kind: 'line', ref: clip2, text: 'heard' })
    expect(answerSpeech(steps.translate, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
    expect(answerSpeech(steps.listen, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
    expect(answerSpeech(steps.listenTranslation, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
    expect(answerSpeech(steps.listenNoLine, lesson)).toEqual({ kind: 'line', ref: undefined, text: '好' })
    expect(answerSpeech(steps.speak, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
  })
  it('says the asked lines of a comprehension question (dialogue order, at most 3), never the whole dialogue', () => {
    expect(answerSpeech(steps.comp, lesson)).toEqual({ kind: 'lines', lines: [{ ref: clip2, text: '二 tts' }, { ref: undefined, text: '四' }] })
    expect(answerSpeech(steps.compMany, lesson)).toEqual({ kind: 'lines', lines: [{ ref: clip, text: '一' }, { ref: clip2, text: '二 tts' }, { ref: undefined, text: '三' }] })
    expect(answerSpeech(steps.compNoRefs, lesson)).toBeNull()
    expect(answerSpeech(steps.compBadRefs, lesson)).toBeNull()
  })
  it('is silent for match-pairs (each word is said at the tap that matches it)', () => {
    expect(answerSpeech(steps.pairs, lesson)).toBeNull()
  })
  it('covers every exercise step type; the decision takes no verdict, so a right and a wrong answer hear the same', () => {
    const kinds = Object.fromEntries(Object.entries(steps).map(([k, s]) => [k, answerSpeech(s, lesson)?.kind ?? null]))
    expect(kinds).toEqual({
      vocabText: 'word', vocabPinyin: 'word', vocabMeaningHanzi: 'word', vocabAudio: 'word',
      cloze: 'line', clozeNoLine: 'line', order: 'line', orderNoClip: 'line', orderAudio: 'line', translate: 'line',
      listen: 'line', listenTranslation: 'line', listenNoLine: 'line',
      comp: 'lines', compMany: 'lines', compNoRefs: null, compBadRefs: null, speak: 'line', pairs: null,
    })
    const types: ExerciseStep['type'][] = ['vocab-choice', 'match-pairs', 'cloze', 'word-order', 'listen-pick', 'translate-choice', 'comprehension', 'speak-line']
    expect(new Set(Object.values(steps).map((s) => s.type))).toEqual(new Set(types))
    expect(answerSpeech.length).toBe(2) // (step, lesson): nothing about right or wrong
  })
})

describe('speakAnswer', () => {
  const play = vi.fn(async () => 'clip' as const)
  const playSequence = vi.fn(async () => {})
  const player = { play, playSequence, stop: vi.fn() } as unknown as ClipPlayer
  beforeEach(() => { vi.clearAllMocks() })

  it('plays the word exactly once after a vocab answer', () => {
    speakAnswer(steps.vocabText, lesson, player, true, getWord)
    expect(playWord).toHaveBeenCalledTimes(1)
    expect(playWord).toHaveBeenCalledWith(word)
    expect(play).not.toHaveBeenCalled()
  })
  it('plays the line through the clip player', () => {
    speakAnswer(steps.cloze, lesson, player, true, getWord)
    expect(play).toHaveBeenCalledWith(clip, 'line tts')
    expect(playWord).not.toHaveBeenCalled()
  })
  it('plays the asked lines of a comprehension question one after the other', () => {
    speakAnswer(steps.comp, lesson, player, true, getWord)
    expect(playSequence).toHaveBeenCalledTimes(1)
    expect((playSequence.mock.calls[0] as unknown[])[0]).toEqual([{ ref: clip2, text: '二 tts' }, { ref: undefined, text: '四' }])
    expect(play).not.toHaveBeenCalled()
  })
  it('plays nothing when the setting is off', () => {
    for (const k of ['vocabText', 'cloze', 'comp']) speakAnswer(steps[k], lesson, player, false, getWord)
    expect(playWord).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
    expect(playSequence).not.toHaveBeenCalled()
  })
  it('plays nothing for silent step types', () => {
    for (const k of ['compNoRefs', 'pairs']) speakAnswer(steps[k], lesson, player, true, getWord)
    expect(playWord).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
    expect(playSequence).not.toHaveBeenCalled()
  })
  it('follows the setting by default (on)', () => {
    speakAnswer(steps.cloze, lesson, player)
    expect(play).toHaveBeenCalledTimes(1)
  })
})

describe('replayAnswer (the feedback sheet 🔊)', () => {
  const play = vi.fn(async () => 'clip' as const)
  const playSequence = vi.fn(async () => {})
  const stop = vi.fn()
  const player = { play, playSequence, stop } as unknown as ClipPlayer
  beforeEach(() => { vi.clearAllMocks() })

  it('replays the same speech, stopping what plays first', () => {
    replayAnswer(steps.translate, lesson, player)!()
    expect(stop).toHaveBeenCalled()
    expect(play).toHaveBeenCalledWith(clip, 'line tts')
    replayAnswer(steps.vocabText, lesson, player)!()
    expect(playWord).toHaveBeenCalledWith({ id: 'w1' })
    replayAnswer(steps.comp, lesson, player)!()
    expect(playSequence).toHaveBeenCalledTimes(1)
  })
  it('offers no button when there is nothing to say', () => {
    expect(replayAnswer(steps.pairs, lesson, player)).toBeNull()
    expect(replayAnswer(steps.compNoRefs, lesson, player)).toBeNull()
  })
})

describe('SPEAK_AFTER_SFX_MS', () => {
  it('lets every verdict sound finish before anything is said (no overlap)', () => {
    for (const name of ['correct', 'wrong', 'heart-lost', 'heart-break'] as const) {
      const ms = Math.max(...SOUNDS[name].map((t) => (t.at + t.dur) * 1000))
      expect(ms, name).toBeLessThanOrEqual(SPEAK_AFTER_SFX_MS)
    }
  })
})

describe('speakWordAfterSfx (practice by skill)', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers() })

  it('says the word once the verdict sound is over, and a cancel (Next) stops it', () => {
    speakWordAfterSfx(word, true)
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS - 1)
    expect(playWord).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(playWord).toHaveBeenCalledTimes(1)
    const cancel = speakWordAfterSfx(word, true)
    cancel()
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS * 2)
    expect(playWord).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })
  it('says nothing when the setting is off', () => {
    speakWordAfterSfx(word, false)
    vi.advanceTimersByTime(SPEAK_AFTER_SFX_MS * 2)
    expect(playWord).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})
