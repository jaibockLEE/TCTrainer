import HanziWriter, { type CharacterJson } from 'hanzi-writer'
import { useEffect, useRef, useState } from 'react'
import { Rating, State, type Grade } from 'ts-fsrs'
import { playWord } from '../../lib/audio'
import { writtenForm } from '../../lib/vocab'
import { Reading } from '../Reading'
import { GradeButtons, WordAnswer, type ExerciseProps } from './common'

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
 * New words show a faint outline to trace; reviews start from a blank box.
 */
export function Write({ card, word, onGrade }: ExerciseProps) {
  const chars = [...writtenForm(word)].filter((c) => /[㐀-鿿]/.test(c))
  const tracing = card.state === State.New
  const [index, setIndex] = useState(0)
  const [mistakes, setMistakes] = useState(0)
  const [helped, setHelped] = useState(false)
  const [loadError, setLoadError] = useState(false)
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
      charDataLoader: (c, onLoad, onError) => { loadStrokes(c).then(onLoad, (e) => { setLoadError(true); onError(e) }) },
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

  // Tracing is for learning, so it's graded gently; from memory it's stricter.
  const perChar = mistakes / Math.max(1, chars.length)
  const suggested: Grade = helped ? Rating.Again
    : tracing ? (perChar <= 2 ? Rating.Good : Rating.Hard)
      : perChar === 0 ? Rating.Good : perChar <= 1 ? Rating.Hard : Rating.Again

  return (
    <>
      <div className="card">
        <p className="prompt">{tracing ? 'New word: trace the characters' : 'Write the characters'}</p>
        {!done && <div className="write-prompt">
          <Reading pinyin={word.pinyin} className="big" />
          <div className="english">{word.english}</div>
          <button className="play" onClick={() => playWord(word)} aria-label="Play audio">▶ Listen</button>
        </div>}

        {!done && <div className="write-progress" aria-label={`Character ${Math.min(index + 1, chars.length)} of ${chars.length}`}>
          {chars.map((c, i) => (
            <span key={i} className={`write-slot${i === index ? ' current' : ''}`} lang="zh-TW">{i < index ? c : ''}</span>
          ))}
        </div>}

        {!done && (
          <>
            <div className="write-box" ref={box} />
            {loadError && <p className="note">Stroke data for this character couldn't be loaded.</p>}
            <div className="compare">
              <button className="secondary" onClick={showMe}>Show me the strokes</button>
            </div>
          </>
        )}

        {done && (
          <>
            <p className={`verdict ${suggested === Rating.Again ? 'wrong' : 'right'}`}>
              {helped ? 'You used the stroke demo. This word will come back soon.'
                : mistakes === 0 ? 'Perfect strokes!'
                  : `${mistakes} stroke mistake${mistakes === 1 ? '' : 's'}.`}
            </p>
            <WordAnswer word={word} />
          </>
        )}
      </div>
      {done && <GradeButtons card={card} onGrade={onGrade} suggested={suggested} />}
    </>
  )
}
