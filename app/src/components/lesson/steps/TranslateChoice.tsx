// translate-choice: read a line (hanzi + reading), pick the English. Response: { picked: string }.
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { Reading } from '../../Reading'
import { showReading } from './reading'
import { LESSON_STEP as T } from '../../../lib/l10n/lesson'
import {
  ChoiceList, findLine, Hanzi, Mixed, PlayButton, Prompt, useClip, useStopwatch, usePromptFocus, type StepProps,
} from './common'

type Step = Extract<ExerciseStep, { type: 'translate-choice' }>

export function TranslateChoice({ step, lesson, player, onAnswer, feedback, autoPlay = true }: StepProps<Step>) {
  const line = findLine(lesson, step.lineId)
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  // The line is read and heard: it plays once when the question comes up (autoplay setting), as the other
  // comprehension steps do; hearing the Chinese does not give the English answer away. Replay on request.
  const clip = useClip(player, line?.audio, line?.tts ?? step.hanzi, autoPlay)
  return (
    <div className="st">
      <Prompt focusRef={focusRef}>{T.translate}</Prompt>
      <div className="st-stimulus">
        <Hanzi text={step.hanzi} />
        {showReading(step, feedback !== null) && <Reading pinyin={step.pinyin} />}
        <PlayButton busy={clip.playing === 'normal'} onClick={() => clip.replay(false)} label={T.playAudio} />
      </div>
      <ChoiceList
        items={step.options.map((o) => ({ key: o, content: <Mixed text={o} /> }))}
        label={T.answers}
        graded={feedback !== null}
        rightIndex={step.options.indexOf(step.answer)}
        onChoose={(i) => onAnswer({ picked: step.options[i] }, { ms: elapsed(), hintsUsed: 0 })}
      />
    </div>
  )
}
