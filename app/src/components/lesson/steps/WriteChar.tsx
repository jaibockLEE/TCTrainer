// write-char: write one character five times over its guide outline (the outline is never hidden).
// Rep 1 opens with the stroke-order demo; reps 2-3 give a hint after 2 misses; reps 4-5 give less help.
// A rep is finished when Hanzi Writer's quiz completes; it reports { mistakes, assisted } upward (the runner counts reps).
// "Show me" and "Show next stroke" are free but mark the rep assisted. No hearts, never right/wrong; may be skipped.
import type HanziWriter from 'hanzi-writer'
import { useCallback, useEffect, useRef, useState } from 'react'
import { playWord, stopAudio } from '../../../lib/audio'
import type { WriteCharResult } from '../../../lib/lesson/runner'
import type { WriteStep } from '../../../lib/lesson/steps'
import { useSettings } from '../../../lib/settings'
import { WORDS_BY_ID } from '../../../lib/vocab'
import { Reading } from '../../Reading'
import { createWriter, css, loadStrokes, mixHex, writerSize } from '../../exercises/hanziWriter'
import { PlayButton, Prompt, usePromptFocus } from './common'
import './write.css'

/** Pause after a finished rep so the learner sees the whole character before the next one starts. */
const REP_PAUSE_MS = 650
/** Boxes this small (or touch screens) are graded a little more leniently. */
const SMALL_BOX = 320

export interface WriteCharProps {
  step: WriteStep
  /** The rep being written, 1-based (the saved rep after a resume). */
  rep: number
  /** All reps are done: the square stays as written and the controls are off. */
  finished: boolean
  /** Host permission to auto-play audio on mount (default true). */
  autoPlay?: boolean
  /** Offer "Skip the rest of the writing" (a character was skipped and more follow). */
  canSkipRest: boolean
  onRep: (mistakes: number, assisted: boolean) => void
  onSkip: (rest: boolean) => void
}

const hintAfter = (rep: number) => (rep <= 3 ? 2 : 3)

interface Controls { showMe: () => void; nextStroke: () => void }

export function WriteChar({ step, rep, finished, autoPlay = true, canSkipRest, onRep, onSkip }: WriteCharProps) {
  const { autoplay } = useSettings()
  const word = WORDS_BY_ID.get(step.wordId)
  const focusRef = usePromptFocus()
  const box = useRef<HTMLDivElement>(null)
  const ctl = useRef<Controls | null>(null)
  const [strokes, setStrokes] = useState<number | null | 'missing'>(null)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [assisted, setAssisted] = useState(false)
  const latest = useRef({ onRep, rep })
  useEffect(() => { latest.current = { onRep, rep } })

  useEffect(() => {
    let live = true
    loadStrokes(step.char).then((d) => { if (live) setStrokes(d.strokes.length) }, () => { if (live) setStrokes('missing') })
    return () => { live = false }
  }, [step.char])

  // Audio prompt for the word on mount (the same rule as the other steps), stopped when the step goes.
  useEffect(() => {
    if (word && autoPlay && autoplay) playWord(word).catch(() => {})
    return () => stopAudio()
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // One Hanzi Writer per rep. Cleanup cancels the quiz and animation and empties the square: nothing leaks.
  useEffect(() => {
    const el = box.current
    if (!el || typeof strokes !== 'number') return
    const n = strokes
    const r = latest.current.rep
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    /** done: strokes finished; base/seg: mistakes of earlier quiz segments / of the running one. */
    const p = { done: 0, base: 0, seg: 0, assisted: false, closed: false }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAssisted(false); setBusy(false); setStatus('')
    const size = writerSize(el)
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
    const leniency = coarse || size <= SMALL_BOX ? 1.2 : 1
    el.replaceChildren()
    const w: HanziWriter = createWriter(el, step.char, { size, outline: true, outlineColor: mixHex(css('--border'), css('--muted'), 0.5) })

    const complete = (mistakes: number) => {
      if (!live || p.closed) return
      p.closed = true
      setBusy(true)
      setStatus(`All ${n} strokes done.`)
      timer = setTimeout(() => { if (live) latest.current.onRep(mistakes, p.assisted) }, REP_PAUSE_MS)
    }
    const startQuiz = (from: number) => {
      p.done = from
      p.seg = 0
      if (from >= n) { complete(p.base); return }
      w.quiz({
        leniency,
        showHintAfterMisses: hintAfter(r),
        highlightOnComplete: r <= 3,
        quizStartStrokeNum: from,
        onMistake: (d) => { p.seg = d.totalMistakes },
        onCorrectStroke: (d) => {
          p.seg = d.totalMistakes
          p.done = n - d.strokesRemaining
          if (live) setStatus(`Stroke ${p.done} of ${n} correct`)
        },
        onComplete: ({ totalMistakes }) => complete(p.base + totalMistakes),
      })
    }
    const afterDemo = () => {
      if (!live) return
      setBusy(false)
      w.hideCharacter()
      setStatus('Now trace it yourself.')
      startQuiz(0)
    }
    ctl.current = {
      showMe: () => {
        if (p.closed) return
        p.assisted = true; p.base += p.seg; p.seg = 0; p.done = 0
        setAssisted(true); setBusy(true); setStatus('Showing the stroke order.')
        w.cancelQuiz()
        w.animateCharacter({ onComplete: afterDemo })
      },
      nextStroke: () => {
        if (p.closed) return
        const k = p.done
        p.assisted = true; p.base += p.seg; p.seg = 0
        setAssisted(true); setBusy(true)
        w.cancelQuiz()
        w.animateStroke(k, {
          onComplete: () => {
            if (!live) return
            setBusy(false)
            setStatus(`Stroke ${k + 1} of ${n} shown`)
            startQuiz(k + 1)
          },
        })
      },
    }

    if (r === 1) {
      // The stroke-order demo opens the first rep; the learner then traces. It counts as assisted.
      p.assisted = true
      setAssisted(true); setBusy(true); setStatus('Watch the stroke order first.')
      w.animateCharacter({ onComplete: afterDemo })
    } else startQuiz(0)

    const stopScroll = (e: TouchEvent) => { if (e.cancelable) e.preventDefault() }
    el.addEventListener('touchmove', stopScroll, { passive: false })
    return () => {
      live = false
      clearTimeout(timer)
      el.removeEventListener('touchmove', stopScroll)
      w.cancelQuiz()
      w.pauseAnimation()
      el.replaceChildren()
      ctl.current = null
    }
    // A new rep, character or stroke data rebuilds the writer; callbacks are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step.char, step.id, strokes, rep])

  const showMe = useCallback(() => ctl.current?.showMe(), [])
  const nextStroke = useCallback(() => ctl.current?.nextStroke(), [])

  const total = step.reps
  const shown = finished ? total : rep
  const label = typeof strokes === 'number' ? `Writing area for ${step.char}, ${strokes} strokes` : `Writing area for ${step.char}`

  if (strokes === 'missing') {
    return (
      <div className="st wr">
        <Prompt focusRef={focusRef}>Write <span lang="zh-TW" className="wr-char">{step.char}</span></Prompt>
        <p className="note" role="status">
          {navigator.onLine
            ? <>No stroke-order data for <span lang="zh-TW">{step.char}</span>, so it can't be practised here.</>
            : <>Stroke data for <span lang="zh-TW">{step.char}</span> isn't saved on this device. Save this book for offline use in Settings.</>}
        </p>
        <button type="button" className="primary gl-continue wr-continue" onClick={() => onSkip(false)}>Continue</button>
      </div>
    )
  }

  const off = busy || finished || strokes === null
  return (
    <div className="st wr">
      <Prompt focusRef={focusRef}>
        Write <span lang="zh-TW" className="wr-char">{step.char}</span>
        {' · '}{finished ? 'done' : `rep ${shown} of ${total}`}
      </Prompt>
      <div className="wr-dots" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`wr-dot${i < (finished ? total : shown - 1) ? ' done' : ''}${!finished && i === shown - 1 ? ' now' : ''}`} />
        ))}
      </div>

      {word && (
        <div className="wr-cue">
          <div className="wr-cue-main">
            <div className="st-english">{word.english}</div>
            <Reading pinyin={word.pinyin} className="big" />
          </div>
          <PlayButton onClick={() => { playWord(word).catch(() => {}) }} label={`Play ${word.english}`} />
        </div>
      )}

      <div
        className="write-box wr-box"
        ref={box}
        role="img"
        aria-label={label}
        data-rep={shown}
        data-assisted={assisted ? 'true' : 'false'}
      />
      <p className="note small wr-status" role="status" aria-live="polite">{status}</p>

      <div className="compare wr-actions">
        <button type="button" className="secondary" disabled={off} onClick={showMe}>Show me</button>
        <button type="button" className="secondary" disabled={off} onClick={nextStroke}>Show next stroke</button>
      </div>
      {!finished && (
        <div className="wr-skips">
          <button type="button" className="ghost" onClick={() => onSkip(false)}>I can't write right now</button>
          {canSkipRest && <button type="button" className="ghost" onClick={() => onSkip(true)}>Skip the rest of the writing</button>}
        </div>
      )}
    </div>
  )
}

/** Shown after the fifth rep: calm, no right/wrong. */
export function WriteSheet({ result, onContinue }: { result: WriteCharResult; onContinue: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => { button.current?.focus({ preventScroll: true }) }, [])
  const unassisted = result.reps.filter((r) => !r.assisted).length
  return (
    <div className="gl-sheet gl-sheet-write" role="group" aria-label="Character done" data-qualified={result.qualified ? 'true' : 'false'}>
      <p className="gl-sheet-title"><span lang="zh-TW">{result.char}</span> done</p>
      <p className="gl-sheet-note">Character done: {unassisted} of {result.reps.length} reps unassisted</p>
      <p className="gl-sheet-answer"><strong>{result.qualified ? 'Qualified' : 'Keep practising'}</strong></p>
      <button ref={button} type="button" className="primary gl-continue" onClick={onContinue}>Continue</button>
    </div>
  )
}
