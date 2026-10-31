import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../audio', () => ({ playWord: vi.fn(async () => {}), stopAudio: vi.fn() }))
vi.mock('../settings', () => ({ getSettings: () => ({ speakCorrect: true }) }))
vi.mock('../vocab', () => ({ WORDS_BY_ID: new Map() }))

import { playWord } from '../audio'
import { answerSpeech, speakCorrectAnswer } from './answerAudio'
import type { ClipPlayer } from './clips'
import type { ExerciseStep } from './steps'
import type { LessonFile } from './types'

const clip = { track: 't', start: 1, end: 2 }
const lesson = {
  dialogues: [{ lines: [{ id: 'l1', audio: clip, tts: 'line tts' }, { id: 'l2' }] }],
} as unknown as LessonFile
const base = { id: 'x', phase: 'vocab', attempt: 0 }
const seg = (h: string) => ({ h, p: '' })
const word = { id: 'w1' } as never
const getWord = (id: string) => (id === 'w1' ? word : undefined)

const steps = {
  vocabText: { ...base, type: 'vocab-choice', wordId: 'w1', mode: 'hanzi-meaning', options: ['a'], answer: 'a' },
  vocabAudio: { ...base, type: 'vocab-choice', wordId: 'w1', mode: 'audio-hanzi', options: ['a'], answer: 'a' },
  cloze: { ...base, type: 'cloze', lineId: 'l1', segs: [seg('你'), seg('好')], blank: 1, options: [], english: '' },
  clozeNoLine: { ...base, type: 'cloze', segs: [seg('你'), seg('好')], blank: 1, options: [], english: '', tts: 'own' },
  order: { ...base, type: 'word-order', lineId: 'l1', prompt: { english: 'hi' }, answer: [seg('你'), seg('好')], bank: [] },
  orderNoClip: { ...base, type: 'word-order', lineId: 'l2', prompt: { english: 'hi' }, answer: [seg('你'), seg('好')], bank: [] },
  translate: { ...base, type: 'translate-choice', lineId: 'l1', hanzi: '你好', pinyin: '', options: [], answer: '' },
  listen: { ...base, type: 'listen-pick', lineId: 'l1', ask: 'line', options: [], answerIndex: 0 },
  comp: { ...base, type: 'comprehension', dialogueId: 'd', question: '', options: [], answerIndex: 0 },
  speak: { ...base, type: 'speak-line', lineId: 'l1', hanzi: '', pinyin: '', english: '' },
  pairs: { ...base, type: 'match-pairs', pairs: [], rightKind: 'english' },
} as unknown as Record<string, ExerciseStep>

describe('answerSpeech', () => {
  it('says the word for text-prompt vocab, nothing for audio prompts', () => {
    expect(answerSpeech(steps.vocabText, lesson)).toEqual({ kind: 'word', wordId: 'w1' })
    expect(answerSpeech(steps.vocabAudio, lesson)).toBeNull()
  })
  it('says the line for cloze, word-order, translate-choice, preferring the lesson clip', () => {
    expect(answerSpeech(steps.cloze, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
    expect(answerSpeech(steps.clozeNoLine, lesson)).toEqual({ kind: 'line', ref: undefined, text: 'own' })
    expect(answerSpeech(steps.order, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
    expect(answerSpeech(steps.orderNoClip, lesson)).toEqual({ kind: 'line', ref: undefined, text: '你好' })
    expect(answerSpeech(steps.translate, lesson)).toEqual({ kind: 'line', ref: clip, text: 'line tts' })
  })
  it('is silent for listen-pick, comprehension, speak-line and match-pairs', () => {
    for (const k of ['listen', 'comp', 'speak', 'pairs']) expect(answerSpeech(steps[k], lesson)).toBeNull()
  })
})

describe('speakCorrectAnswer', () => {
  const play = vi.fn(async () => 'clip' as const)
  const player = { play, stop: vi.fn() } as unknown as ClipPlayer
  beforeEach(() => { vi.clearAllMocks() })

  it('plays the word exactly once for a correct vocab answer', () => {
    speakCorrectAnswer(steps.vocabText, true, lesson, player, true, getWord)
    expect(playWord).toHaveBeenCalledTimes(1)
    expect(playWord).toHaveBeenCalledWith(word)
    expect(play).not.toHaveBeenCalled()
  })
  it('plays the line through the clip player', () => {
    speakCorrectAnswer(steps.cloze, true, lesson, player, true, getWord)
    expect(play).toHaveBeenCalledWith(clip, 'line tts')
    expect(playWord).not.toHaveBeenCalled()
  })
  it('plays nothing for a wrong answer or when the setting is off', () => {
    speakCorrectAnswer(steps.vocabText, false, lesson, player, true, getWord)
    speakCorrectAnswer(steps.cloze, false, lesson, player, true, getWord)
    speakCorrectAnswer(steps.vocabText, true, lesson, player, false, getWord)
    speakCorrectAnswer(steps.cloze, true, lesson, player, false, getWord)
    expect(playWord).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
  })
  it('plays nothing for silent step types', () => {
    for (const k of ['listen', 'comp', 'speak', 'pairs', 'vocabAudio']) speakCorrectAnswer(steps[k], true, lesson, player, true, getWord)
    expect(playWord).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
  })
})
