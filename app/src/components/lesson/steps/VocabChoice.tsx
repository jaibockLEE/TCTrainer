// vocab-choice: pick 1 of 4 for a word. Modes: hanzi-meaning, hanzi-pinyin, meaning-hanzi, audio-*.
// Response: { picked: option string }.
import { useCallback, useEffect, useState } from 'react'
import { playWord, speakTextAsync } from '../../../lib/audio'
import { useSettings } from '../../../lib/settings'
import { speakableText, WORDS_BY_ID } from '../../../lib/vocab'
import { Reading } from '../../Reading'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import {
  ChoiceList, Hanzi, PlayButton, Prompt, useStopwatch, usePromptFocus, type StepProps,
} from './common'

type Step = Extract<ExerciseStep, { type: 'vocab-choice' }>

export function VocabChoice({ step, onAnswer, feedback, autoPlay = true }: StepProps<Step>) {
  const word = WORDS_BY_ID.get(step.wordId)
  const { autoplay } = useSettings()
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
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

  // Audio prompts play on mount; text prompts play the word once graded (like the Review choice).
  useEffect(() => {
    if (isAudio && autoPlay && autoplay) play(false)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => {
    if (feedback && !isAudio && autoplay) play(false)
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [feedback !== null])

  const question = target === 'pinyin' ? 'How is this pronounced?' : target === 'hanzi' ? 'Which word is this?' : 'What does this mean?'
  const rightIndex = step.options.indexOf(step.answer)
  const items = step.options.map((o) => ({
    key: o,
    content: target === 'pinyin' ? <Reading pinyin={o} /> : target === 'hanzi' ? <Hanzi text={o} /> : <span>{o}</span>,
  }))

  return (
    <div className="st">
      <Prompt focusRef={focusRef}>{isAudio ? 'Listen, then answer. ' : ''}{question}</Prompt>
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
      <ChoiceList
        items={items}
        label="Answers"
        graded={feedback !== null}
        rightIndex={rightIndex}
        onChoose={(i) => onAnswer({ picked: step.options[i] }, { ms: elapsed(), hintsUsed: 0 })}
      />
    </div>
  )
}
