// Which sound effect a graded answer in "Practice by skill" (flashcards, pinyin, meaning, speaking, writing) makes.
// Same sounds as the guided lessons (lib/sfx.ts), so every drill answers with a chime or a soft "not quite".
import { Rating, type Grade } from 'ts-fsrs'
import type { Sfx } from './sfx'

/** A missed answer (Again) is 'wrong'; Hard, Good and Easy are 'correct'. */
export const sfxForGrade = (g: Grade): Sfx => (g === Rating.Again ? 'wrong' : 'correct')
