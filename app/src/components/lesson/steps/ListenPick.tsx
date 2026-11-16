// listen-pick: hear a line (auto-plays, replay + slow), pick the matching line or translation.
// Readings of the audio line stay hidden until answered; "Show text" appears after 2 replays
// and is reported as meta.hintsUsed. Response: { index }.
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { showReading } from './reading'
import { LESSON_STEP as T } from '../../../lib/l10n/lesson'
import {
  ChoiceList, ClipControls, findLine, HanziReading, Mixed, Prompt, TextHint, useClip, useStopwatch,
  usePromptFocus, useTextHint, type StepProps,
} from './common'

type Step = Extract<ExerciseStep, { type: 'listen-pick' }>

export function ListenPick({ step, lesson, player, onAnswer, feedback, autoPlay = true }: StepProps<Step>) {
  const answer = step.options[step.answerIndex]
  const line = findLine(lesson, step.lineId)
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  const clip = useClip(player, step.audio, step.tts ?? line?.tts ?? answer.hanzi, autoPlay)
  const hint = useTextHint(clip.replays, feedback !== null)
  const reading = showReading(step, feedback !== null)
  const items = step.options.map((o, i) => ({
    key: `${i}:${o.hanzi}`,
    content: step.ask === 'line'
      ? <HanziReading hanzi={o.hanzi} pinyin={reading ? o.pinyin : undefined} />
      : <Mixed text={o.english} />,
  }))
  return (
    <div className="st">
      <Prompt focusRef={focusRef}>{step.ask === 'line' ? T.listenLine : T.listenMeaning}</Prompt>
      <ClipControls clip={clip} />
      <TextHint hint={hint}>
        <HanziReading hanzi={answer.hanzi} pinyin={reading ? answer.pinyin : undefined} />
        <span>{answer.english}</span>
      </TextHint>
      <ChoiceList
        items={items}
        label={T.answers}
        graded={feedback !== null}
        rightIndex={step.answerIndex}
        onChoose={(index) => onAnswer({ index }, { ms: elapsed(), hintsUsed: hint.hintsUsed })}
      />
    </div>
  )
}
