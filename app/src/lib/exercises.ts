import type { Skill } from './db'

export type Exercise = 'pinyin' | 'meaning' | 'speaking' | 'writing' | 'flashcards'

export const EXERCISES: { id: Exercise; name: string; icon: string; description: string }[] = [
  { id: 'pinyin', name: 'Pinyin quiz', icon: '拼', description: 'Characters → pick the right pinyin' },
  { id: 'meaning', name: 'Meaning quiz', icon: '意', description: 'Characters → pick the English meaning' },
  { id: 'speaking', name: 'Speaking', icon: '說', description: 'Words and sentences → say it, then compare' },
  { id: 'writing', name: 'Writing', icon: '寫', description: 'Pinyin and English → write the characters' },
  { id: 'flashcards', name: 'Flashcards', icon: '卡', description: 'Mixed recognition, recall and listening' },
]

const FLASHCARD_SKILLS: Skill[] = ['recognition', 'recall', 'listening']

export function skillsFor(exercise: Exercise): Skill[] {
  return exercise === 'flashcards' ? FLASHCARD_SKILLS : [exercise]
}

export function exerciseOf(skill: Skill): Exercise {
  return FLASHCARD_SKILLS.includes(skill) ? 'flashcards' : (skill as Exercise)
}
