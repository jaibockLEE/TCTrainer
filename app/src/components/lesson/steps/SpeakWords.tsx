// speak-words: the "Say it in Chinese" round as a guided-lesson question (components/SpeakWordsRound.tsx). One answer for
// the whole round (SpeakWordsResponse: how each word ended); GuidedLesson rates each word's speaking card from it
// (rateWord.ts rateSpeakWords). Costs no hearts. Skipping is per card, with the round's own "↻ Skip" button next to the
// microphone (owner, 2026-12: one skip, not a second "Skip this one" link under the round).
import { useCallback } from 'react'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import type { WordResult } from '../../../lib/speech/wordRound'
import { SpeakWordsRound } from '../../SpeakWordsRound'
import { Prompt, usePromptFocus, useStopwatch, type StepProps } from './common'
import { SPEAK_MORE as S } from '../../../lib/l10n/lesson'

type Step = Extract<ExerciseStep, { type: 'speak-words' }>

export function SpeakWords({ step, onAnswer }: StepProps<Step> & { onSkip?: () => void }) {
  const focusRef = usePromptFocus()
  const elapsed = useStopwatch()
  const done = useCallback((results: WordResult[]) => {
    onAnswer({ words: results }, { ms: elapsed(), hintsUsed: 0 })
  }, [onAnswer, elapsed])
  return (
    <div className="st sw-step">
      <Prompt focusRef={focusRef}>{S.sayPrompt}</Prompt>
      <SpeakWordsRound words={step.words} onDone={done} />
    </div>
  )
}
