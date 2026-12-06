// Shell chrome for a guided lesson: top bar (exit, progress, hearts), exit confirm,
// and the feedback sheet that follows each graded answer.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useFit } from '../../lib/useFit'
import { stopAudio } from '../../lib/audio'
import { replayAnswer, SPEAK_AFTER_SFX_MS, speakAnswer } from '../../lib/lesson/answerAudio'
import { getSettings } from '../../lib/settings'
import { playSfx } from '../../lib/sfx'
import type { ClipPlayer } from '../../lib/lesson/clips'
import type { AlmostKind, Verdict } from '../../lib/lesson/grade'
import { ALMOST, HEADINGS } from '../../lib/labels'
import { LESSON_FRAME as F, LESSON_PICK_FAULT, SPEAK_MORE } from '../../lib/l10n/lesson'
import type { ExerciseStep } from '../../lib/lesson/steps'
import { repeatsAtOnce } from '../../lib/lesson/runner'
import { answerPinyin } from '../../lib/lesson/tiles'
import type { LessonFile } from '../../lib/lesson/types'
import { FireBar } from '../FireBar'
import { Reading } from '../Reading'
import { Hearts } from './Hearts'
import { findLine, HanziReading, Mixed } from './steps/common'

/** Match-pairs: the last word was spoken at the tap; delay the verdict sound until it is done. */
const AFTER_WORD_MS = 700

export function StepFrame({ progress, streak = 0, mistakes, maxHearts, showHearts, answered, announce, onExit, stepKey, children, footer }: {
  progress: number
  /** Right answers in a row in this run: sets the progress bar on fire (components/FireBar.tsx). */
  streak?: number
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
        <button type="button" className="ghost gl-exit" onClick={() => setOpen(true)} aria-label={F.leaveLesson}>✕</button>
        <FireBar pct={pct} streak={streak} label={F.progress} />
        {showHearts && <Hearts mistakes={mistakes} max={maxHearts} />}
      </header>
      <div className="gl-sr" role="status" aria-live="polite">{announce}</div>
      <div className="gl-body" ref={body}>{children}</div>
      {footer}
      <dialog ref={dialog} className="gl-dialog" onClose={() => setOpen(false)} aria-labelledby="gl-leave-title">
        <h2 id="gl-leave-title">{F.leaveTitle}</h2>
        <p>{answered
          ? F.leaveSaved
          : F.leaveNothing}</p>
        <div className="gl-dialog-actions">
          <button type="button" className="secondary" autoFocus onClick={() => setOpen(false)}>{F.keepGoing}</button>
          <button type="button" className="danger" onClick={() => { setOpen(false); onExit() }}>{F.leave}</button>
        </div>
      </dialog>
    </div>
  )
}

// ---- feedback ----------------------------------------------------------------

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

/**
 * A speaking answer's sheet shows the line itself (always: a "Repeat after me" line was hidden until now): "Great job
 * saying:" for a pass on a hidden line, "Nice! You said:" for a pass on a shown one, "The line was:" otherwise.
 */
function SaidLine({ step, ok }: { step: Extract<ExerciseStep, { type: 'speak-line' }>; ok: boolean }) {
  return (
    <div className="gl-said">
      <p className="gl-sheet-note gl-said-title">{ok ? (step.hidden ? SPEAK_MORE.greatJobSaying : SPEAK_MORE.niceYouSaid) : SPEAK_MORE.youTried}</p>
      <HanziReading hanzi={step.hanzi} pinyin={step.pinyin} />
      <p className="gl-sheet-note gl-said-en"><Mixed text={step.english} /></p>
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
  const replay = replayAnswer(step, lesson, player)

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
    // The "Say it in Chinese" round already played a quiet sound per word (and its fanfare when perfect).
    if (step.type === 'speak-words') return
    const name = verdict.correct ? 'correct' : heartLost ? (heartEvent === 'broken' ? 'heart-break' : 'heart-lost') : 'wrong'
    // Match-pairs already said the last word at the tap: let it finish before the sound.
    if (step.type === 'match-pairs' && getSettings().speakCorrect) setTimeout(() => playSfx(name), AFTER_WORD_MS)
    else playSfx(name)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Once the verdict sound is over, say the word / sentence (right or wrong answer alike, but a passed speaking question
  // stays quiet: lib/lesson/answerAudio.ts speaksAfter).
  // Leaving the sheet (Continue, Escape, a new step) cancels it and silences anything still playing.
  useEffect(() => {
    const t = setTimeout(() => speakAnswer(step, lesson, player, undefined, undefined, verdict.correct), SPEAK_AFTER_SFX_MS)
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
  const title = ok ? F.correctTitle : almost ? F.almost : F.notQuite
  return (
    <div className={`gl-sheet ${ok ? 'gl-sheet-right' : 'gl-sheet-wrong'}`} role="group" aria-label={ok ? F.correct : almost ? F.almost : F.notQuite}>
      <p className="gl-sheet-title">
        <span aria-hidden="true">{ok ? '✓' : almost ? '≈' : '✗'}</span> {title}
        {replay && <button type="button" className="gl-mini" onClick={replay} aria-label={F.playAgain}>🔊</button>}
      </p>
      {step.type === 'speak-line' && <SaidLine step={step} ok={ok} />}
      {step.type === 'speak-words' && verdict.wordsRight !== undefined && (
        <p className="gl-sheet-note">{SPEAK_MORE.wordsRight(verdict.wordsRight ?? 0, step.words.length)}</p>
      )}
      {(!ok || step.type === 'word-order') && step.type !== 'speak-line' && step.type !== 'speak-words' && (
        <p className="gl-sheet-answer">
          {step.type === 'match-pairs' ? F.pairs : F.answer}
          <strong><Expected step={step} verdict={verdict} lesson={lesson} /></strong>
        </p>
      )}
      {verdict.nearMiss && <p className="gl-sheet-note">{F.nearMiss}</p>}
      {verdict.pinyinFault && <p className="gl-sheet-note">{LESSON_PICK_FAULT[verdict.pinyinFault]}</p>}
      {almost && <p className="gl-sheet-note">{F.partial(verdict.score)}</p>}
      {step.type === 'match-pairs' && verdict.mistakes !== undefined && verdict.mistakes > 0 && (
        <p className="gl-sheet-note">{F.wrongPairings(verdict.mistakes)}</p>
      )}
      {step.explain && <p className="gl-sheet-note" data-content=""><Mixed text={step.explain} /></p>}
      {!ok && retry && <p className="gl-sheet-note">{repeatsAtOnce(step) ? F.backNext : F.backLater}</p>}
      {heartLost && <p className="gl-sheet-note">{heartEvent === 'broken' ? F.heartBroke : F.heartCracked}</p>}
      <button ref={button} type="button" className="primary gl-continue" onClick={go}>{F.continue}</button>
    </div>
  )
}
