import type { Skill } from './db'
import { tr } from './i18n'
import { SKILL_DRILLS } from './labels'

export type Exercise = 'pinyin' | 'meaning' | 'speaking' | 'writing' | 'flashcards'

export const EXERCISES: { id: Exercise; name: string; icon: string; description: string }[] = [
  { id: 'pinyin', name: SKILL_DRILLS.pinyin, icon: '拼', description: tr('Characters → build the pinyin from syllables and tones', '漢字 → 用音節和聲調拼出拼音') },
  { id: 'meaning', name: SKILL_DRILLS.meaning, icon: '意', description: tr('Characters → pick the English meaning', '漢字 → 選出英文意思') },
  { id: 'speaking', name: SKILL_DRILLS.speaking, icon: '說', description: tr('Words and sentences → say it, then compare', '單字和句子 → 說出來，再比較') },
  { id: 'writing', name: SKILL_DRILLS.writing, icon: '寫', description: tr('Pinyin and English → write the characters', '拼音和英文 → 寫出漢字') },
  { id: 'flashcards', name: SKILL_DRILLS.flashcards, icon: '卡', description: tr('Mixed recognition, recall and listening', '認字、回想和聽力混合練習') },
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
export const SENTENCE_DRILL = { id: 'sentences', name: SKILL_DRILLS.sentences, icon: '句', description: tr('English → tap the Chinese words in order', '英文 → 照順序點中文詞語') } as const
