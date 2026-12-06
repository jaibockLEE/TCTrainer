// Practice -> Speaking: "Repeat after me" for a WORD (lib/speech/speakMix.ts practiceWordMode 'repeat'). The word's audio
// plays, the word is hidden as one blank per character that fills in (green) as it is heard, "Show text (no XP)" reveals
// it, and the answer reveals hanzi + pinyin + English. It is the guided lesson's speak-line step (step.wordId) in a
// standalone host, graded with the lesson's rule and turned into the card's rating: a pass Good (Hard when the text was
// shown), partial credit Hard (not mastery evidence), otherwise Again.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Rating, type Grade } from 'ts-fsrs'
import { playSfx } from '../../lib/sfx'
import { gradeSpeakLine, type SpeakResponse, type Verdict } from '../../lib/lesson/grade'
import type { ExerciseStep } from '../../lib/lesson/steps'
import type { LessonFile } from '../../lib/lesson/types'
import { SPEAK_AFTER_SFX_MS, speakAnswer } from '../../lib/lesson/answerAudio'
import { wordClipPlayer } from '../../lib/speech/wordPlayer'
import type { RateOptions } from '../../lib/srs'
import { writtenForm } from '../../lib/vocab'
import { SpeakLine } from '../lesson/steps/SpeakLine'
import { ContinueButton, NextReview, type ExerciseProps } from './common'
import { tr } from '../../lib/i18n'
import { STUDY } from '../../lib/l10n/study'

type Step = Extract<ExerciseStep, { type: 'speak-line' }>

/** A word is not part of a lesson file: the speak-line step finds no dialogue line in it and plays the word itself. */
const NO_LESSON = { dialogues: [], grammar: [], intro: [] } as unknown as LessonFile

/** The speak-line step for a word's "Repeat after me" (the same shape a lesson plan holds for one, lib/lesson/generate.ts). */
function wordRepeatStep(word: { id: string; pinyin: string; english: string }, hanzi: string): Step {
  return {
    id: `speak-line:word-${word.id}`, phase: 'speak', attempt: 0, type: 'speak-line', lineId: `word:${word.id}`,
    wordId: word.id, hanzi, pinyin: word.pinyin.split('/')[0].trim(), english: word.english, hidden: true,
  }
}

export function SpeakRepeat({ card, word, onGrade }: ExerciseProps) {
  const hanzi = writtenForm(word)
  const step = useMemo(() => wordRepeatStep(word, hanzi), [word, hanzi])
  const player = useMemo(() => wordClipPlayer(word.id, hanzi), [word.id, hanzi])
  useEffect(() => () => player.dispose(), [player])
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [hinted, setHinted] = useState(false)
  const answer = (r: unknown, meta?: { hintsUsed: number }) => {
    setHinted((meta?.hintsUsed ?? 0) > 0)
    setVerdict(gradeSpeakLine(step, r as SpeakResponse))
  }
  // The verdict sound once; then, for an answer that is not a pass, the word again (a pass plays only the right sound).
  const sounded = useRef<Verdict | null>(null)
  useEffect(() => {
    if (!verdict || sounded.current === verdict) return
    sounded.current = verdict
    playSfx(verdict.correct ? 'correct' : 'wrong')
  }, [verdict])
  useEffect(() => {
    if (!verdict) return
    const t = setTimeout(() => speakAnswer(step, NO_LESSON, player, undefined, undefined, verdict.correct), SPEAK_AFTER_SFX_MS)
    return () => { clearTimeout(t); player.stop() }
  }, [verdict, player, step])

  const grade: Grade | undefined = !verdict ? undefined
    : verdict.correct ? (hinted ? Rating.Hard : Rating.Good)
      : verdict.partial ? Rating.Hard : Rating.Again
  const opts: RateOptions | undefined = verdict && !verdict.correct && verdict.partial ? { partialCredit: true } : undefined

  return (
    <>
      <div className="card sentence-card speak-repeat">
        <SpeakLine step={step} lesson={NO_LESSON} player={player} onAnswer={answer} feedback={verdict} />
      </div>
      {verdict && grade !== undefined && (
        <div className="next-area">
          <p className="next-review" role="status">{verdict.correct
            ? tr('Well done. That counts as a pass.', '做得好，這次算通過。')
            : verdict.partial ? tr('Almost there. This word will come back soon.', '差一點了。這個詞很快會再出現。') : tr('Not yet. This word will come back soon.', '還不行。這個詞很快會再出現。')}</p>
          <NextReview card={card} grade={grade} />
          <ContinueButton onClick={() => onGrade(grade, opts)} label={STUDY.next} />
        </div>
      )}
    </>
  )
}
