// comprehension: a question about the dialogue; pick 1 of N. Response: { index }.
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { ChoiceList, Mixed, Prompt, useStopwatch, usePromptFocus, type StepProps } from './common'

type Step = Extract<ExerciseStep, { type: 'comprehension' }>

export function Comprehension({ step, onAnswer, feedback }: StepProps<Step>) {
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  return (
    <div className="st">
      <Prompt focusRef={focusRef}>Tap the best answer about the conversation</Prompt>
      <p className="st-english"><Mixed text={step.question} /></p>
      <ChoiceList
        items={step.options.map((o, i) => ({ key: `${i}:${o}`, content: <Mixed text={o} /> }))}
        label="Answers"
        graded={feedback !== null}
        rightIndex={step.answerIndex}
        onChoose={(index) => onAnswer({ index }, { ms: elapsed(), hintsUsed: 0 })}
      />
    </div>
  )
}
