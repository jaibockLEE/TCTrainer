import { useCallback, useEffect, useState } from 'react'
import { playWord } from '../../lib/audio'
import { playSfx } from '../../lib/sfx'
import { hanziOptions, meaningOptions } from '../../lib/distractors'
import { gradeChoice } from '../../lib/grading'
import { useChoiceKeys } from '../lesson/steps/common'
import { NextButton, useSayWordAfterVerdict, WordAnswer, type ExerciseProps } from './common'
import { tr } from '../../lib/i18n'
import { STUDY } from '../../lib/l10n/study'

/**
 * The flashcard skills (recognition, recall, listening) as a question the app checks, for mixed sessions (Review and
 * Weak words), where a "Did you know it?" self-mark is not good evidence:
 *  - recognition: the characters → pick the meaning
 *  - listening:   the word is played → pick the meaning (the characters stay hidden until answered)
 *  - recall:      the meaning → pick the characters
 * The same card is rated (Good / Hard after a slow answer / Again when wrong), as in Choice.tsx.
 */
export function CheckedCard({ card, word, onGrade }: ExerciseProps) {
  const recall = card.skill === 'recall'
  const listening = card.skill === 'listening'
  const [options] = useState(() => (recall ? hanziOptions(word) : meaningOptions(word)))
  const answer = recall ? word.hanzi : word.english
  const [picked, setPicked] = useState<string | null>(null)
  const [shownAt] = useState(() => Date.now())
  const [answerMs, setAnswerMs] = useState(0)
  const correct = picked === answer
  // After the right/wrong sound the word is said (right or wrong), stopped by Next.
  const sayWord = useSayWordAfterVerdict(word)

  useEffect(() => {
    if (listening) playWord(word)
  }, [listening, word])

  const pick = useCallback((i: number) => {
    if (picked !== null) return
    setPicked(options[i])
    setAnswerMs(Date.now() - shownAt)
    const ok = options[i] === answer
    playSfx(ok ? 'correct' : 'wrong')
    sayWord()
  }, [picked, options, answer, shownAt, sayWord])
  useChoiceKeys(options.length, picked === null, pick)

  const prompt = recall
    ? tr('Which is the Chinese for this?', '中文是哪一個？')
    : listening ? tr('What did you hear?', '你聽到了什麼？') : tr('What does this mean?', '這是什麼意思？')
  const done = picked !== null
  return (
    <>
      <div className="card" data-checked-skill={card.skill}>
        <p className="prompt">{prompt}</p>
        <div className="card-front compact">
          {card.skill === 'recognition' && <div className="hanzi" lang="zh-TW">{word.hanzi}</div>}
          {recall && <div className="english big">{word.english}</div>}
          {listening && <button type="button" className="play big-play" onClick={() => playWord(word)} aria-label={STUDY.playAudio}>▶</button>}
        </div>
        <div className="choices" role="group" aria-label={tr('Answers', '答案')}>
          {options.map((o, i) => {
            const state = picked === null ? '' : o === answer ? 'right' : o === picked ? 'wrong' : 'faded'
            return (
              <button key={o} className={`choice ${state}`} onClick={() => pick(i)} disabled={picked !== null}>
                <span className="choice-key">{i + 1}</span>
                <span lang={recall ? 'zh-TW' : undefined} className={recall ? 'choice-hanzi' : undefined}>{o}</span>
              </button>
            )
          })}
        </div>
        <div role="status">
          {done && (
            <>
              <p className={`verdict ${correct ? 'right' : 'wrong'}`}>
                {correct ? tr('Correct!', '答對了！') : tr('Not quite. Here is the answer:', '不太對。答案是：')}
              </p>
              <WordAnswer word={word} showHanzi={card.skill !== 'recognition'} />
            </>
          )}
        </div>
      </div>
      {done && <NextButton card={card} grade={gradeChoice(correct, answerMs)} onGrade={onGrade} />}
    </>
  )
}
