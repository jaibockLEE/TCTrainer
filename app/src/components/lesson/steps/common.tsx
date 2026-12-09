/**
 * Shared contract and atoms for the guided-lesson exercise steps (WP-F2).
 * F1 (shell) and F3 (SpeakLine) import from here; keep this file stable.
 *
 * CONTRACT
 *   Every step component is `(props: StepProps<ThatStep>) => JSX`. It renders only the
 *   question area. The HOST (shell) owns Check/Continue, the feedback sheet, hearts and
 *   sounds, and grades the response with `gradeStep(step, response)` from lib/lesson.
 *
 *   - `onAnswer(response, meta)` is called ONCE, when the student commits (tap on a choice,
 *     last pair matched, or the Check action of a tile step). `response` is the exact
 *     `StepResponse` shape grade.ts expects:
 *       vocab-choice / translate-choice / cloze  -> { picked: string }
 *       listen-pick / comprehension              -> { index: number }
 *       word-order                               -> { placed: Seg[] }   (order placed)
 *       match-pairs                              -> { mistakes, matched }
 *       speak-line (F3)                          -> SpeakResponse
 *     `meta.ms` is time since the step mounted; `meta.hintsUsed` counts hints taken
 *     (listening steps "Show text" before answering). Hints count against XP, not hearts.
 *   - `feedback` is null until the host has graded; then the step locks (no more input)
 *     and shows right / wrong / faded states. Steps never grade themselves.
 *   - `setCheckable(ready, check)` (optional): tile steps (word-order) call it whenever the
 *     answer becomes ready/unready. The host shows its Check button enabled when `ready`
 *     and calls `check()` on press (which then calls onAnswer). If the host omits it the
 *     step renders its own inline Check button, so it also works standalone.
 *   - `player` is the lesson's ClipPlayer (getClipPlayer(lesson)); the host creates it once,
 *     preloads it and disposes it. Steps call player.play / player.stop only.
 *   - `autoPlay` (default true): the host sets false for the first audio step of a session
 *     until the student has tapped something (browsers block autoplay). Effective autoplay is
 *     `autoPlay && settings.autoplay`. When blocked, the step still shows a big Play button.
 *   - Keyboard: choices respond to keys 1..N while unanswered (window listener, ignored when
 *     typing in an input). word-order: Backspace returns the last tile. Enter on the Check
 *     button is the host's/native button behavior.
 *   - READING RULE (owner feedback): steps where the task is to listen to or read Chinese and
 *     translate hide pinyin/zhuyin until the answer is graded, so learners use the audio/hanzi
 *     and not the reading. One source of truth: `showReading(step, graded)` in ./reading.ts;
 *     steps pass its result to SegLine / TileBank / HanziReading (they render no reading when
 *     false). Always shown: steps that test the reading (vocab-choice *-pinyin, match-pairs
 *     with pinyin), speak-line, teach/intro screens, the dialogue player, word cards (incl.
 *     'Remind me'). After grading the reading is revealed in the step and the feedback sheet.
 *     Where shown, <Reading> follows the user's pinyin/zhuyin/both setting.
 *   - Focus: on mount the step prompt (`.st-prompt`, tabIndex -1) receives focus (no scroll)
 *     so screen readers announce the question.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { ClipPlayer } from '../../../lib/lesson/clips'
import type { Verdict, StepResponse } from '../../../lib/lesson/grade'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import type { ClipRef, DialogueLine, LessonFile, Seg } from '../../../lib/lesson/types'
import { getSettings, useSettings } from '../../../lib/settings'
import { Reading } from '../../Reading'
import { MarkedReading } from '../MarkedReading'
import type { TileStatus } from '../../../lib/lesson/tiles'
import { isPunctTile, MISSING_LABEL, PUNCT_TILE_LABEL, TILE_LABEL } from '../../../lib/lesson/tiles'
import { LESSON_STEP as T } from '../../../lib/l10n/lesson'
import { segsReading } from './reading'
import './steps.css'

export type { StepResponse, Verdict }

export interface AnswerMeta {
  /** Milliseconds from mount to commit. */
  ms: number
  /** Hints taken before answering (0 or 1 today). */
  hintsUsed: number
  /**
   * One tap (owner, 2026-12): the answer was sent by the button that also moves on (a judged speaking attempt's
   * "Continue" / "Next →"). The host grades it and goes straight to the next question: no feedback sheet, no second tap.
   */
  advance?: boolean
}

export interface StepProps<S extends ExerciseStep = ExerciseStep> {
  step: S
  lesson: LessonFile
  player: ClipPlayer
  onAnswer: (response: StepResponse, meta: AnswerMeta) => void
  feedback: Verdict | null
  setCheckable?: (ready: boolean, check: () => void) => void
  /** Host permission to auto-play audio on mount (default true). */
  autoPlay?: boolean
}

export type OptionState = 'idle' | 'selected' | 'right' | 'wrong' | 'faded'

// ---- helpers ------------------------------------------------------------

export const segsText = (segs: readonly Seg[]) => segs.map((s) => s.h).join('')

/** Finds a dialogue line by id across the lesson's dialogues. */
export function findLine(lesson: LessonFile, lineId: string | undefined): DialogueLine | undefined {
  if (!lineId) return undefined
  for (const d of lesson.dialogues) for (const l of d.lines) if (l.id === lineId) return l
  return undefined
}

/** Option state after grading: the correct one green, the picked wrong one red, the rest faded. */
export function optionState(i: number, picked: number | null, rightIndex: number, graded: boolean): OptionState {
  if (!graded) return picked === i ? 'selected' : 'idle'
  if (i === rightIndex) return 'right'
  return picked === i ? 'wrong' : 'faded'
}

// ---- hooks --------------------------------------------------------------

/** Elapsed-time clock started at mount. */
export function useStopwatch(): () => number {
  const [start] = useState(() => Date.now())
  return useCallback(() => Date.now() - start, [start])
}

/** Moves focus to the prompt on mount so assistive tech announces the question. */
export function usePromptFocus() {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  return ref
}

/** Keys 1..count call onPick(index) while `active`. Ignored inside inputs and with modifiers. */
export function useChoiceKeys(count: number, active: boolean, onPick: (i: number) => void) {
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (!getSettings().digitShortcuts) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (!/^[1-9]$/.test(e.key)) return
      const i = Number(e.key) - 1
      if (i < count) { e.preventDefault(); onPick(i) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [count, active, onPick])
}

/**
 * Plays a clip (or the computer voice) with replay and slow controls.
 * Auto-plays once on mount when allowed. `replays` counts student-initiated plays.
 */
export function useClip(player: ClipPlayer, ref: ClipRef | undefined, text: string, autoPlay = true) {
  const { autoplay } = useSettings()
  const [playing, setPlaying] = useState<null | 'normal' | 'slow'>(null)
  const [replays, setReplays] = useState(0)
  const token = useRef(0)
  const latest = useRef({ ref, text })
  useEffect(() => { latest.current = { ref, text } })

  const play = useCallback((slow = false) => {
    const id = ++token.current
    setPlaying(slow ? 'slow' : 'normal')
    const done = () => { if (id === token.current) setPlaying(null) }
    player.play(latest.current.ref, latest.current.text, slow ? { rate: 0.6 } : undefined).then(done, done)
  }, [player])

  useEffect(() => {
    if (autoPlay && autoplay) play(false)
    const t = token
    return () => { t.current++; player.stop() }
    // Mount-only on purpose: auto-play once per step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const replay = useCallback((slow = false) => { setReplays((n) => n + 1); play(slow) }, [play])
  return { playing, replay, replays }
}

/** Shared "Show text" hint for listening steps. Available after `after` replays; free once graded. */
export function useTextHint(replays: number, graded: boolean, after = 2) {
  const [revealed, setRevealed] = useState(false)
  return {
    shown: revealed || graded,
    available: !graded && !revealed && replays >= after,
    hintsUsed: revealed ? 1 : 0,
    reveal: () => setRevealed(true),
  }
}

/**
 * Wires a tile step to the host's Check button, or reports that an inline one is needed.
 * `check` may change every render; the host sees one stable function.
 */
export function useCheckable(setCheckable: StepProps['setCheckable'], ready: boolean, check: () => void) {
  const latest = useRef(check)
  useEffect(() => { latest.current = check })
  const stable = useCallback(() => latest.current(), [])
  useEffect(() => {
    setCheckable?.(ready, stable)
    return () => setCheckable?.(false, stable)
  }, [setCheckable, ready, stable])
  return { inline: !setCheckable, check: stable }
}

// ---- atoms --------------------------------------------------------------

/** Hanzi with the right language tag. */
export function Hanzi({ text, className = '' }: { text: string; className?: string }) {
  return <span className={`st-hanzi ${className}`} lang="zh-TW">{text}</span>
}

/** Plain text in which runs of CJK characters are tagged lang="zh-TW". */
export function Mixed({ text }: { text: string }) {
  const parts = text.split(/([⺀-鿿豈-﫿＀-￯]+)/)
  return <>{parts.map((p, i) => (i % 2 ? <span key={i} lang="zh-TW">{p}</span> : p))}</>
}

/** Hanzi over its reading (pinyin / zhuyin / both per settings, tone-colored). */
export function HanziReading({ hanzi, pinyin, size = 'md' }: { hanzi: string; pinyin?: string; size?: 'md' | 'lg' }) {
  return (
    <span className={`st-hr st-hr-${size}`}>
      <Hanzi text={hanzi} />
      {pinyin ? <Reading pinyin={pinyin} /> : null}
    </span>
  )
}

/** A line of segs with its reading below. Segment `blank` shows a gap, or `fill` once chosen. */
export function SegLine({ segs, blank, fill, fillState, showReading = true, readingText, marked = null }: {
  segs: readonly Seg[]
  blank?: number
  fill?: string | null
  fillState?: OptionState
  showReading?: boolean
  /** Reading line to show instead of the default (gap as '___'). */
  readingText?: string
  /** Syllable ordinals of the reading to mark (the gap word after grading). */
  marked?: readonly number[] | null
}) {
  const reading = readingText ?? segsReading(segs, blank)
  return (
    <div className="st-seg-line">
      <p className="st-sentence" lang="zh-TW">
        {segs.map((s, i) =>
          i === blank
            ? <span key={i} className={`st-blank ${fill ? `st-${fillState ?? 'selected'}` : ''}`} role="img" aria-label={fill ?? T.blank}>{fill ?? '   '}</span>
            : <span key={i}>{s.h}</span>,
        )}
      </p>
      {showReading && reading && <p className="st-sentence-reading" data-testid="cloze-reading"><MarkedReading pinyin={reading} marked={marked} /></p>}
    </div>
  )
}

/** Prompt heading; receives focus on mount. */
export function Prompt({ children, focusRef }: { children: ReactNode; focusRef: RefObject<HTMLHeadingElement | null> }) {
  return <h2 className="st-prompt" tabIndex={-1} ref={focusRef}>{children}</h2>
}

/** Round play button. */
export function PlayButton({ onClick, label = T.playAudio, busy = false, large = false, slow = false }: {
  onClick: () => void
  label?: string
  busy?: boolean
  large?: boolean
  slow?: boolean
}) {
  return (
    <button type="button" className={`st-play ${large ? 'st-play-lg' : ''} ${busy ? 'st-busy' : ''}`} onClick={onClick} aria-label={label}>
      <span aria-hidden="true">{slow ? '🐢' : '🔊'}</span>
    </button>
  )
}

/** Play + slow buttons for a useClip() result. */
export function ClipControls({ clip }: { clip: ReturnType<typeof useClip> }) {
  return (
    <div className="st-clip-controls">
      <PlayButton large busy={clip.playing === 'normal'} onClick={() => clip.replay(false)} label={clip.replays === 0 ? T.playAudio : T.replayAudio} />
      <PlayButton busy={clip.playing === 'slow'} slow onClick={() => clip.replay(true)} label={T.playSlowly} />
    </div>
  )
}

/**
 * "Show text (no XP)" button and the revealed transcript for listening steps. The button says what it costs, like
 * "Remind me (no heart lost, but no XP)": the answer is still graded, but earns no XP (meta.hintsUsed). Never shown by itself.
 */
export function TextHint({ hint, children }: { hint: ReturnType<typeof useTextHint>; children: ReactNode }) {
  return (
    <div className="st-hint">
      {hint.available && (
        <button type="button" className="secondary st-hint-btn" data-testid="show-text" onClick={hint.reveal}>
          {T.showText} <span className="st-remind-sub">{T.showTextSub}</span>
        </button>
      )}
      {hint.shown && <div className="st-transcript" role="note">{children}</div>}
    </div>
  )
}

/** One selectable answer. Numbered for keys 1-9. */
export function OptionButton({ index, state = 'idle', disabled, onClick, children, ariaLabel }: {
  index?: number
  state?: OptionState
  disabled?: boolean
  onClick: () => void
  children: ReactNode
  ariaLabel?: string
}) {
  return (
    <button
      type="button"
      className={`choice st-option st-${state} ${state === 'right' ? 'right' : state === 'wrong' ? 'wrong' : state === 'faded' ? 'faded' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={state === 'selected'}
      aria-label={ariaLabel}
    >
      {index !== undefined && <span className="choice-key" aria-hidden="true">{index + 1}</span>}
      <span className="st-option-body">{children}</span>
      {state === 'right' && <span className="st-mark" role="img" aria-label={T.correct}>✓</span>}
      {state === 'wrong' && <span className="st-mark" role="img" aria-label={T.incorrect}>✗</span>}
    </button>
  )
}

export interface ChoiceItem { key: string; content: ReactNode; ariaLabel?: string }

/**
 * A list of options answered by tap or keys 1..N. Locks after the first pick or once graded.
 * `onChoose(i)` fires once. Right/wrong states show only after `graded`.
 */
export function ChoiceList({ items, label, graded, rightIndex, onChoose }: {
  items: ChoiceItem[]
  label: string
  graded: boolean
  rightIndex: number
  onChoose: (i: number) => void
}) {
  const [picked, setPicked] = useState<number | null>(null)
  const locked = graded || picked !== null
  const choose = useCallback((i: number) => {
    if (locked) return
    setPicked(i)
    onChoose(i)
  }, [locked, onChoose])
  useChoiceKeys(items.length, !locked, choose)
  return (
    <div className="choices st-choices" role="group" aria-label={label}>
      {items.map((it, i) => (
        <OptionButton key={it.key} index={i} state={optionState(i, picked, rightIndex, graded)} disabled={locked} onClick={() => choose(i)} ariaLabel={it.ariaLabel}>
          {it.content}
        </OptionButton>
      ))}
    </div>
  )
}

// ---- tiles --------------------------------------------------------------

export interface Tile { key: string; seg: Seg; used?: boolean; /** Wordle-style result of a wrong answer. */ status?: TileStatus; /** Bank tile the answer needed but the learner left out (after a wrong check). */ missing?: boolean }

const TILE_MARK: Record<TileStatus, string> = { right: '✓', misplaced: '↔', absent: '✗' }

/** A word tile; a real button, Space/Enter toggles it. With `status` it shows the result (colour + mark + label). */
export function TileButton({ seg, onClick, disabled, state = 'idle', showReading = true, status, missing, away }: {
  seg: Seg
  missing?: boolean
  /** Being dragged out of its row (word order): hidden, takes no space. */
  away?: boolean
  showReading?: boolean
  onClick: () => void
  disabled?: boolean
  state?: OptionState
  status?: TileStatus
}) {
  const punct = isPunctTile(seg)
  const label = status ? `${seg.h}${T.sep}${(punct ? PUNCT_TILE_LABEL : TILE_LABEL)[status]}`
    : missing ? `${seg.h}${T.sep}${punct ? `${T.punctuation}${T.sep}` : ''}${MISSING_LABEL}` : punct ? `${seg.h}${T.sep}${T.punctuation}` : seg.h
  return (
    <button
      type="button"
      className={`st-tile st-${state}${status ? ` st-t-${status}` : ''}${missing ? ' st-t-missing' : ''}${punct ? ' st-tile-punct' : ''}${away ? ' st-wo-away' : ''}`}
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      data-tile-status={status}
      data-tile-missing={missing ? 'true' : undefined}
    >
      <Hanzi text={seg.h} />
      {showReading && seg.p ? <Reading pinyin={seg.p} /> : null}
      {status && <span className="st-tile-mark" aria-hidden="true">{TILE_MARK[status]}</span>}
      {missing && <span className="st-tile-mark" aria-hidden="true">+</span>}
    </button>
  )
}

/** A wrapping row of tiles. Used tiles keep their slot as an empty placeholder (bank). */
export function TileBank({ tiles, onTap, disabled, label, state, live, empty, showReading = true, gap, away }: {
  showReading?: boolean
  tiles: Tile[]
  onTap: (key: string) => void
  disabled?: boolean
  label: string
  state?: OptionState
  /** Announce contents politely (answer row). */
  live?: boolean
  empty?: ReactNode
  /** Word-order drag preview: an empty slot (`.st-wo-gap`, not a tile) of this size, rendered before tiles[at]. */
  gap?: { at: number; width: number; height: number } | null
  /** Word-order drag: the key of a tile being dragged out of this row; it stays mounted (it holds the pointer) but takes no space. */
  away?: string | null
}) {
  const slot = gap ? <span key="st-wo-gap" className="st-wo-gap" aria-hidden="true" data-testid="wo-gap" style={{ width: gap.width, height: gap.height }} /> : null
  const items = tiles.map((t) =>
    t.used
      ? <span key={t.key} className="st-tile st-ghost" aria-hidden="true"><Hanzi text={t.seg.h} /></span>
      : <TileButton key={t.key} seg={t.seg} state={state} status={t.status} missing={t.missing} showReading={showReading} disabled={disabled} onClick={() => onTap(t.key)} away={t.key === away} />,
  )
  if (slot && gap) items.splice(Math.max(0, Math.min(items.length, gap.at)), 0, slot)
  return (
    <div className="st-tiles" role="group" aria-label={label} aria-live={live ? 'polite' : undefined}>
      {tiles.length === 0 && !gap && empty}
      {items}
    </div>
  )
}
