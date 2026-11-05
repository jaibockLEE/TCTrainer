// vocab-choice: pick 1 of 4 for a word. Modes: hanzi-meaning, hanzi-pinyin, meaning-hanzi, audio-*.
// Response: { picked: option string }.
import { useCallback, useEffect, useState } from 'react'
import { playWord, speakTextAsync } from '../../../lib/audio'
import { useSettings } from '../../../lib/settings'
import { speakableText, WORDS_BY_ID } from '../../../lib/vocab'
import { RemindMe, useRemind } from './RemindMe'
import { Reading } from '../../Reading'
import { PinyinBuild } from '../../PinyinBuild'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import {
  ChoiceList, Hanzi, PlayButton, Prompt, useStopwatch, usePromptFocus, type StepProps,
} from './common'

type Step = Extract<ExerciseStep, { type: 'vocab-choice' }>

/** One line saying exactly what to do. */
const INSTRUCTION: Record<Step['mode'], string> = {
  'hanzi-meaning': 'Tap the English meaning of this word',
  'hanzi-pinyin': 'Tap how this word is pronounced',
  'meaning-hanzi': 'Tap the Chinese word that has this meaning',
  'audio-meaning': 'Listen, then tap the English meaning of the word you hear',
  'audio-pinyin': 'Listen, then tap how the word you hear is pronounced',
  'audio-hanzi': 'Listen, then tap the Chinese word you hear',
}

export function VocabChoice({ step, lesson, player, onAnswer, feedback, autoPlay = true }: StepProps<Step>) {
  const word = WORDS_BY_ID.get(step.wordId)
  const { autoplay } = useSettings()
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  const remind = useRemind()
  const [busy, setBusy] = useState<null | 'normal' | 'slow'>(null)
  const [source, target] = step.mode.split('-') as [string, 'meaning' | 'pinyin' | 'hanzi']
  const isAudio = source === 'audio'

  const play = useCallback((slow = false) => {
    if (!word) return
    setBusy(slow ? 'slow' : 'normal')
    const done = () => setBusy(null)
    if (slow) speakTextAsync(speakableText(word), 0.5).then(done, done)
    else playWord(word).then(done, done)
  }, [word])

  // Audio prompts play on mount. Text prompts are silent until the answer is right: the
  // feedback sheet then says the word once (see lib/lesson/answerAudio.ts).
  useEffect(() => {
    if (isAudio && autoPlay && autoplay) play(false)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Pinyin answers: tap the tone on the pinyin you think is right (runs saved before this tap a toned option).
  const tonePick = step.pick === 'tiles'
  const question = INSTRUCTION[step.mode]
  const rightIndex = step.options.indexOf(step.answer)
  const items = (tonePick ? [] : step.options).map((o) => ({
    key: o,
    content: target === 'pinyin' ? <Reading pinyin={o} /> : target === 'hanzi' ? <Hanzi text={o} /> : <span>{o}</span>,
  }))

  return (
    <div className="st">
      <Prompt focusRef={focusRef}>{question}</Prompt>
      <div className="st-stimulus">
        {isAudio && (
          <div className="st-clip-controls">
            <PlayButton large busy={busy === 'normal'} onClick={() => play(false)} label="Play audio" />
            <PlayButton slow busy={busy === 'slow'} onClick={() => play(true)} label="Play slowly" />
          </div>
        )}
        {source === 'hanzi' && <Hanzi text={word?.hanzi ?? ''} />}
        {source === 'meaning' && <p className="st-english">{word?.english ?? ''}</p>}
      </div>
      {tonePick ? (
        <PinyinBuild
          tiles={step.options}
          answer={step.answer}
          graded={feedback !== null}
          onSubmit={(built) => onAnswer({ built }, { ms: elapsed(), hintsUsed: remind.hintsUsed })}
        />
      ) : (
        <ChoiceList
          items={items}
          label="Answers"
          graded={feedback !== null}
          rightIndex={rightIndex}
          onChoose={(i) => onAnswer({ picked: step.options[i] }, { ms: elapsed(), hintsUsed: remind.hintsUsed })}
        />
      )}
      <RemindMe remind={remind} wordIds={[step.wordId]} lesson={lesson} player={player} graded={feedback !== null} />
    </div>
  )
}
