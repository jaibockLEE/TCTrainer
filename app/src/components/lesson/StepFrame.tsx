// Shell chrome for a guided lesson: top bar (exit, progress, hearts), exit confirm,
// and the feedback sheet that follows each graded answer.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFit } from '../../lib/useFit'
import { playWord, stopAudio } from '../../lib/audio'
import { speakAnswer } from '../../lib/lesson/answerAudio'
import { getSettings } from '../../lib/settings'
import { playSfx } from '../../lib/sfx'
import type { ClipPlayer } from '../../lib/lesson/clips'
import type { AlmostKind, Verdict } from '../../lib/lesson/grade'
import { ALMOST, HEADINGS } from '../../lib/labels'
import { PICK_FAULT_NOTE } from '../../lib/pinyinPick'
import type { ExerciseStep } from '../../lib/lesson/steps'
import { answerPinyin } from '../../lib/lesson/tiles'
import type { LessonFile } from '../../lib/lesson/types'
import { WORDS_BY_ID } from '../../lib/vocab'
import { Reading } from '../Reading'
import { Hearts } from './Hearts'
import { findLine, Mixed, segsText } from './steps/common'

/** Let the chime finish before the answer is spoken. */
const CHIME_MS = 350
/** Match-pairs: the last word was spoken at the tap; delay the verdict sound until it is done. */
const AFTER_WORD_MS = 700

export function StepFrame({ progress, mistakes, maxHearts, showHearts, answered, announce, onExit, stepKey, children, footer }: {
  progress: number
  /** Mistakes so far (each cracks or breaks half a heart, see lib/lesson/hearts.ts). */
  mistakes: number
  maxHearts: number
  showHearts: boolean
  /** Whether any answer has been given (changes the exit message). */
  answered: boolean
  /** Polite announcement (e.g. heart lost). */
  announce: string
  onExit: () => void
  /** Changes whenever the screen moves to another step or card: the page scrolls to the top and the heading is focused. */
  stepKey?: string
  children: ReactNode
  footer?: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100)

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal?.()
    if (!open && d.open) d.close()
  }, [open])

  // A new step or teach card (the next batch of words included) starts at the top: scroll instantly (never animated,
  // so reduced motion is respected) and move focus to the heading without scrolling, unless the step already focused something.
  useEffect(() => {
    if (stepKey === undefined) return
    try { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }) } catch { window.scrollTo(0, 0) }
    const b = body.current
    if (b) b.scrollTop = 0
    const active = document.activeElement
    if (!b || (active && active !== document.body && b.contains(active))) return
    const h = b.querySelector<HTMLElement>('h1, h2, h3, [role="heading"]')
    if (!h) return
    if (!h.hasAttribute('tabindex')) h.tabIndex = -1
    h.focus({ preventScroll: true })
  }, [stepKey])

  // One screen: the body takes the space between the top bar and the footer; when its content is taller, text and spacing
  // step down a size level (lib/fit.ts, CSS --k in lesson.css) until it fits; past the last level the body scrolls by itself.
  useFit(body)

  // Escape opens the confirm (when it is already open the dialog handles it).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !open && !e.defaultPrevented) setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className="guided">
      <h1 className="sr-only">{HEADINGS.lessonPageH1}</h1>
      <header className="gl-top">
        <button type="button" className="ghost gl-exit" onClick={() => setOpen(true)} aria-label="Leave lesson">✕</button>
        <div className="gl-bar" role="progressbar" aria-label="Lesson progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
        {showHearts && <Hearts mistakes={mistakes} max={maxHearts} />}
      </header>
      <div className="gl-sr" role="status" aria-live="polite">{announce}</div>
      <div className="gl-body" ref={body}>{children}</div>
      {footer}
      <dialog ref={dialog} className="gl-dialog" onClose={() => setOpen(false)} aria-labelledby="gl-leave-title">
        <h2 id="gl-leave-title">Leave this lesson?</h2>
        <p>{answered
          ? "Your progress is saved — resume any time. This lesson won't be marked complete until you finish it."
          : 'You have not answered anything yet.'}</p>
        <div className="gl-dialog-actions">
          <button type="button" className="secondary" autoFocus onClick={() => setOpen(false)}>Keep going</button>
          <button type="button" className="danger" onClick={() => { setOpen(false); onExit() }}>Leave</button>
        </div>
      </dialog>
    </div>
  )
}

// ---- feedback ----------------------------------------------------------------

/** What to play again on the feedback sheet, or null when the step has no sound. */
function replayFor(step: ExerciseStep, lesson: LessonFile, player: ClipPlayer): (() => void) | null {
  const line = 'lineId' in step ? findLine(lesson, step.lineId) : undefined
  const say = (ref: Parameters<ClipPlayer['play']>[0], text: string) => () => { player.play(ref, text).catch(() => {}) }
  switch (step.type) {
    case 'listen-pick': return say(step.audio ?? line?.audio, step.tts ?? line?.tts ?? step.options[step.answerIndex].hanzi)
    case 'cloze': return say(step.audio ?? line?.audio, step.tts ?? line?.tts ?? segsText(step.segs))
    case 'speak-line': return say(step.audio ?? line?.audio, step.tts ?? line?.tts ?? step.hanzi)
    case 'word-order': return 'audio' in step.prompt ? say(step.prompt.audio, step.prompt.tts ?? segsText(step.answer)) : null
    case 'vocab-choice': {
      const w = WORDS_BY_ID.get(step.wordId)
      return w ? () => { playWord(w) } : null
    }
    default: return null
  }
}

function Expected({ step, verdict, lesson }: { step: ExerciseStep; verdict: Verdict; lesson: LessonFile }) {
  if (step.type === 'vocab-choice' && step.mode.endsWith('pinyin')) return <Reading pinyin={verdict.expected} />
  if (step.type === 'cloze') {
    const seg = step.segs[step.blank]
    return <>{seg.h}{seg.p && <> (<Reading pinyin={seg.p} />)</>}</>
  }
  if (step.type === 'word-order') {
    // The whole sentence with its punctuation, and its pinyin punctuated the same way: the dialogue line's own pinyin
    // when the question is that line, otherwise built from the tiles.
    const line = findLine(lesson, step.lineId)
    const sameLine = line?.pinyin && line.hanzi.replace(/\s/g, '') === verdict.expected.replace(/\s/g, '')
    const pinyin = sameLine ? line.pinyin : answerPinyin(step.answer)
    return <><Mixed text={verdict.expected} />{pinyin && <span className="gl-sheet-pinyin">(<Reading pinyin={pinyin} />)</span>}</>
  }
  return <Mixed text={verdict.expected} />
}

/**
 * "So close!": a nearly right first try (verdict.almost). Encouraging, no sound, no answer given away; one Try again
 * button (focused; Enter / Space work as on the feedback sheet) that asks the same question again.
 */
export function AlmostSheet({ kind, onTryAgain }: { kind: AlmostKind; onTryAgain: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  const shownAt = useRef(0)
  useEffect(() => {
    shownAt.current = Date.now()
    button.current?.focus({ preventScroll: true })
  }, [])
  const go = () => { if (Date.now() - shownAt.current > 250) onTryAgain() }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, dialog')) return
      e.preventDefault()
      go()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onTryAgain])
  return (
    <div className="gl-sheet gl-sheet-almost" role="group" aria-label={ALMOST.title} data-almost={kind}>
      <p className="gl-sheet-title"><span aria-hidden="true">≈</span> {ALMOST.title}</p>
      <p className="gl-sheet-note">{ALMOST[kind]}</p>
      <button ref={button} type="button" className="primary gl-continue gl-try-again" onClick={go}>{ALMOST.tryAgain}</button>
    </div>
  )
}

export function FeedbackSheet({ step, verdict, lesson, player, retry, heartLost, heartEvent, onContinue }: {
  step: ExerciseStep
  verdict: Verdict
  lesson: LessonFile
  player: ClipPlayer
  /** The step will come back later in this run. */
  retry: boolean
  heartLost: boolean
  /** What the mistake did to its heart: the first one cracks it, the second breaks it. */
  heartEvent?: 'cracked' | 'broken'
  onContinue: () => void
}) {
  const button = useRef<HTMLButtonElement>(null)
  const shownAt = useRef(0)
  const replay = replayFor(step, lesson, player)

  useEffect(() => {
    shownAt.current = Date.now()
    button.current?.focus({ preventScroll: true })
  }, [])

  // One verdict sound per sheet (remounted per answer). The ref stops strict-mode's
  // double-invoked effect from playing twice; a lost heart gets its own combined sound.
  const sounded = useRef(false)
  useEffect(() => {
    if (sounded.current) return
    sounded.current = true
    const name = verdict.correct ? 'correct' : heartLost ? (heartEvent === 'broken' ? 'heart-break' : 'heart-lost') : 'wrong'
    // Match-pairs already said the last word at the tap: let it finish before the sound.
    if (step.type === 'match-pairs' && getSettings().speakCorrect) setTimeout(() => playSfx(name), AFTER_WORD_MS)
    else playSfx(name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // After the short chime, say the word / sentence (right or wrong answer). Leaving the sheet
  // (Continue, Escape, a new step) cancels it and silences anything still playing.
  useEffect(() => {
    const t = setTimeout(() => speakAnswer(step, lesson, player), CHIME_MS)
    return () => { clearTimeout(t); player.stop(); stopAudio() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Enter/Space continue when focus is not on another control. A short guard stops the key
  // press that submitted the answer from also dismissing the sheet.
  const go = () => { if (Date.now() - shownAt.current > 250) onContinue() }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, dialog')) return
      e.preventDefault()
      go()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onContinue])

  const ok = verdict.correct
  // A speak-line with partial credit: calm wording, no cross, and the score.
  const almost = !ok && verdict.partial === true
  const title = ok ? 'Correct!' : almost ? 'Almost there' : 'Not quite'
  return (
    <div className={`gl-sheet ${ok ? 'gl-sheet-right' : 'gl-sheet-wrong'}`} role="group" aria-label={ok ? 'Correct' : almost ? 'Almost there' : 'Not quite'}>
      <p className="gl-sheet-title">
        <span aria-hidden="true">{ok ? '✓' : almost ? '≈' : '✗'}</span> {title}
        {replay && <button type="button" className="gl-mini" onClick={replay} aria-label="Play again">🔊</button>}
      </p>
      {(!ok || step.type === 'word-order') && (
        <p className="gl-sheet-answer">
          {step.type === 'match-pairs' ? 'Pairs: ' : 'Answer: '}
          <strong><Expected step={step} verdict={verdict} lesson={lesson} /></strong>
        </p>
      )}
      {verdict.nearMiss && <p className="gl-sheet-note">Right words, wrong order.</p>}
      {verdict.pinyinFault && <p className="gl-sheet-note">{PICK_FAULT_NOTE[verdict.pinyinFault]}</p>}
      {almost && <p className="gl-sheet-note">Score {verdict.score}. Partial credit, and no heart lost.</p>}
      {step.type === 'match-pairs' && verdict.mistakes !== undefined && verdict.mistakes > 0 && (
        <p className="gl-sheet-note">{verdict.mistakes} wrong pairing{verdict.mistakes === 1 ? '' : 's'}.</p>
      )}
      {step.explain && <p className="gl-sheet-note"><Mixed text={step.explain} /></p>}
      {!ok && retry && <p className="gl-sheet-note">{step.type === 'vocab-choice' && step.drill ? 'This one will come back next.' : 'This one will come back later.'}</p>}
      {heartLost && <p className="gl-sheet-note">{heartEvent === 'broken' ? 'Your heart broke.' : 'Your heart cracked.'}</p>}
      <button ref={button} type="button" className="primary gl-continue" onClick={go}>Continue</button>
    </div>
  )
}
