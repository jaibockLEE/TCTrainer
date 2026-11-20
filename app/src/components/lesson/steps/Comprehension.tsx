// comprehension: a question about the dialogue; pick 1 of N. Response: { index }.
// The lines it asks about are shown above it (Snippet), with a play button for each, so it is never asked blind; they
// play through once when the question comes up (autoplay setting), and answering stops them.
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { ChoiceList, Mixed, Prompt, useStopwatch, usePromptFocus, type StepProps } from './common'
import { Snippet } from './Snippet'
import { LESSON_STEP as T } from '../../../lib/l10n/lesson'

type Step = Extract<ExerciseStep, { type: 'comprehension' }>

export function Comprehension({ step, lesson, player, onAnswer, feedback, autoPlay = true }: StepProps<Step>) {
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  return (
    <div className="st st-comp">
      <Prompt focusRef={focusRef}>{T.comprehension}</Prompt>
      <Snippet step={step} lesson={lesson} player={player} graded={feedback !== null} autoPlay={autoPlay} />
      <p className="st-english st-comp-question"><Mixed text={step.question} /></p>
      <ChoiceList
        items={step.options.map((o, i) => ({ key: `${i}:${o}`, content: <Mixed text={o} /> }))}
        label={T.answers}
        graded={feedback !== null}
        rightIndex={step.answerIndex}
        onChoose={(index) => onAnswer({ index }, { ms: elapsed(), hintsUsed: 0 })}
      />
    </div>
  )
}
