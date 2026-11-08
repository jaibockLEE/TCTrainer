import type { Skill } from './db'
import { SKILL_DRILLS } from './labels'

export type Exercise = 'pinyin' | 'meaning' | 'speaking' | 'writing' | 'flashcards'

export const EXERCISES: { id: Exercise; name: string; icon: string; description: string }[] = [
  { id: 'pinyin', name: SKILL_DRILLS.pinyin, icon: '拼', description: 'Characters → build the pinyin from syllables and tones' },
  { id: 'meaning', name: SKILL_DRILLS.meaning, icon: '意', description: 'Characters → pick the English meaning' },
  { id: 'speaking', name: SKILL_DRILLS.speaking, icon: '說', description: 'Words and sentences → say it, then compare' },
  { id: 'writing', name: SKILL_DRILLS.writing, icon: '寫', description: 'Pinyin and English → write the characters' },
  { id: 'flashcards', name: SKILL_DRILLS.flashcards, icon: '卡', description: 'Mixed recognition, recall and listening' },
]

const FLASHCARD_SKILLS: Skill[] = ['recognition', 'recall', 'listening']

export function skillsFor(exercise: Exercise): Skill[] {
  return exercise === 'flashcards' ? FLASHCARD_SKILLS : [exercise]
}

export function exerciseOf(skill: Skill): Exercise {
  return FLASHCARD_SKILLS.includes(skill) ? 'flashcards' : (skill as Exercise)
}

/**
 * Sentences: put the Chinese words of a dialogue line in order (the lesson's word-order question). It has no flashcards or
 * schedule, so it is not an `Exercise` id; the Study screen lists it after the five card drills (components/SentenceBuild.tsx).
 */
export const SENTENCE_DRILL = { id: 'sentences', name: SKILL_DRILLS.sentences, icon: '句', description: 'English → tap the Chinese words in order' } as const
