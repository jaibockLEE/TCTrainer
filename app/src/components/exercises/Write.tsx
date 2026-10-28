import HanziWriter, { type CharacterJson } from 'hanzi-writer'
import { useEffect, useRef, useState } from 'react'
import { Rating } from 'ts-fsrs'
import { playWord } from '../../lib/audio'
import { gradeWriting } from '../../lib/grading'
import { FIRST_TRIES, writingStage } from '../../lib/srs'
import { writtenForm } from '../../lib/vocab'
import { Reading } from '../Reading'
import { AnswerButtons, NextButton, WordAnswer, type ExerciseProps } from './common'

const strokeCache = new Map<string, Promise<CharacterJson>>()

function loadStrokes(char: string): Promise<CharacterJson> {
  if (!strokeCache.has(char)) {
    strokeCache.set(char, fetch(`${import.meta.env.BASE_URL}hanzi/${encodeURIComponent(char)}.json`).then((r) => {
      if (!r.ok) throw new Error(`No stroke data for ${char}`)
      return r.json()
    }))
  }
  return strokeCache.get(char)!
}

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/**
 * Pinyin + English → write the characters stroke by stroke.
 * A new word is first tried FIRST_TRIES times: the first with the character
 * shown to trace, the rest from a blank box (the app hints after misses). How
 * the tries go decides how many guided traces follow; words written well need
 * no guide.
 */
export function Write({ card, word, onGrade }: ExerciseProps) {
  const chars = [...writtenForm(word)].filter((c) => /[㐀-鿿]/.test(c))
  const stage = writingStage(card)
  // The first try and the guided practice show the character to trace over; the other tries are from memory.
  const tracing = stage === 'guided' || (stage === 'try' && (card.tries ?? 0) === 0)
  const [index, setIndex] = useState(0)
  const [mistakes, setMistakes] = useState(0)
  const [helped, setHelped] = useState(false)
  /** Characters with no stroke data (or not downloaded while offline); shown but not graded. */
  const [skipped, setSkipped] = useState<string[]>([])
  const box = useRef<HTMLDivElement>(null)
  const writer = useRef<HanziWriter | null>(null)
  const done = index >= chars.length

  // One Hanzi Writer per character; each completed quiz moves to the next.
  useEffect(() => {
    if (done || !box.current) return
    const el = box.current
    const size = Math.min(el.clientWidth, 300)
    el.innerHTML = ''
    const w = HanziWriter.create(el, chars[index], {
      width: size,
      height: size,
      padding: 8,
      showCharacter: false,
      showOutline: tracing,
      strokeColor: css('--text'),
      outlineColor: css('--border'),
      drawingColor: css('--text'),
      highlightColor: css('--tone-4'),
      drawingWidth: 24,
      charDataLoader: (c, onLoad, onError) => {
        loadStrokes(c).then(onLoad, (e) => {
          onError(e)
          setSkipped((s) => [...s, c])
          setTimeout(() => setIndex((i) => i + 1), 0)
        })
      },
    })
    writer.current = w
    w.quiz({
      showHintAfterMisses: 3,
      onComplete: ({ totalMistakes }) => {
        setMistakes((m) => m + totalMistakes)
        setTimeout(() => setIndex((i) => i + 1), 600)
      },
    })
    return () => { w.cancelQuiz(); el.innerHTML = '' }
    // chars is derived from word; re-run only when the character changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, done, tracing, word.id])

  const showMe = () => {
    const w = writer.current
    if (!w) return
    setHelped(true)
    w.cancelQuiz()
    w.animateCharacter({
      onComplete: () => {
        w.hideCharacter()
        w.quiz({
          showHintAfterMisses: 3,
          onComplete: ({ totalMistakes }) => {
            setMistakes((m) => m + totalMistakes)
            setTimeout(() => setIndex((i) => i + 1), 600)
          },
        })
      },
    })
  }

  const graded = chars.length - skipped.length
  const grade = gradeWriting({ checked: graded, mistakes, usedDemo: helped, tracing })

  return (
    <>
      <div className="card">
        <p className="prompt">{stage === 'try' ? `New word: ${tracing ? 'trace' : 'try writing'} the characters (try ${(card.tries ?? 0) + 1} of ${FIRST_TRIES})`
          : tracing ? `Guided practice: trace the characters (${card.guidedLeft} left)`
            : 'Write the characters'}</p>
        {!done && <div className="write-prompt">
          <Reading pinyin={word.pinyin} className="big" />
          <div className="english">{word.english}</div>
          <button className="play" onClick={() => playWord(word)} aria-label="Play audio">▶ Listen</button>
        </div>}

        {!done && <div className="write-progress" aria-label={`Character ${Math.min(index + 1, chars.length)} of ${chars.length}`}>
          {chars.map((c, i) => (
            <span key={i} className={`write-slot${i === index ? ' current' : ''}`} lang="zh-TW">{i < index || tracing ? c : ''}</span>
          ))}
        </div>}

        {!done && (
          <>
            <div className="write-box" ref={box} />
            <div className="compare">
              <button className="secondary" onClick={showMe}>Show me the strokes</button>
            </div>
          </>
        )}

        {done && (
          <>
            {graded > 0 && (
              <p className={`verdict ${grade === Rating.Again ? 'wrong' : 'right'}`}>
                {helped ? 'You used the stroke demo. This word will come back soon.'
                  : mistakes === 0 ? 'Perfect strokes!'
                    : `${mistakes} stroke mistake${mistakes === 1 ? '' : 's'}.`}
              </p>
            )}
            {skipped.length > 0 && (
              <p className="note">
                {navigator.onLine
                  ? <>No stroke-order data for <span lang="zh-TW">{skipped.join(' ')}</span>, so {skipped.length === 1 ? "it wasn't" : "they weren't"} checked.</>
                  : <>Stroke data for <span lang="zh-TW">{skipped.join(' ')}</span> isn't saved on this device. Save this book for offline use in Settings.</>}
              </p>
            )}
            <WordAnswer word={word} />
          </>
        )}
      </div>
      {done && (grade !== undefined
        ? <NextButton card={card} grade={grade} onGrade={onGrade} />
        // No character could be checked: only the student knows.
        : <AnswerButtons question="Did you write it correctly?" no="Not quite" yes="Yes" onAnswer={(yes) => onGrade(yes ? Rating.Good : Rating.Again)} />)}
    </>
  )
}
