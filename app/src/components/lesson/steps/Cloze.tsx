// cloze: a sentence with one word missing; pick the word. Response: { picked: hanzi }.
import { useState } from 'react'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { clozeView, showReading } from './reading'
import { RemindMe, useRemind } from './RemindMe'
import { LESSON_STEP as T } from '../../../lib/l10n/lesson'
import {
  ChoiceList, Hanzi, Mixed, PlayButton, Prompt, SegLine, segsText, useClip, useStopwatch, usePromptFocus,
  type StepProps,
} from './common'

type Step = Extract<ExerciseStep, { type: 'cloze' }>

export function Cloze({ step, lesson, player, onAnswer, feedback }: StepProps<Step>) {
  const elapsed = useStopwatch()
  const remind = useRemind()
  const focusRef = usePromptFocus()
  const [picked, setPicked] = useState<string | null>(null)
  // Sentence is shown in full text, so audio is on request only.
  const clip = useClip(player, step.audio, step.tts ?? segsText(step.segs), false)
  const right = step.segs[step.blank].h
  const graded = feedback !== null
  const view = clozeView(step.segs, step.blank, picked, graded)
  return (
    <div className="st">
      <Prompt focusRef={focusRef}>{T.cloze}</Prompt>
      <div className="st-stimulus">
        <SegLine
          segs={step.segs}
          showReading={showReading(step, graded)}
          blank={step.blank}
          fill={view.fill}
          fillState={view.fillState}
          readingText={view.reading}
          marked={view.marked}
        />
        {graded && picked !== null && picked !== right && (
          <p className="st-picked" data-testid="cloze-picked">{T.picked}<Hanzi text={picked} /></p>
        )}
        <p className="st-english"><Mixed text={step.english} /></p>
        <PlayButton busy={clip.playing === 'normal'} onClick={() => clip.replay(false)} label={T.playSentence} />
      </div>
      <ChoiceList
        items={step.options.map((o) => ({ key: o, content: <Hanzi text={o} /> }))}
        label={T.answers}
        graded={graded}
        rightIndex={step.options.indexOf(right)}
        onChoose={(i) => {
          setPicked(step.options[i])
          onAnswer({ picked: step.options[i] }, { ms: elapsed(), hintsUsed: remind.hintsUsed })
        }}
      />
      <RemindMe remind={remind} wordIds={[step.segs[step.blank].wordId]} lesson={lesson} player={player} graded={graded} />
    </div>
  )
}
