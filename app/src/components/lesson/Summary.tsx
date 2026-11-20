// End-of-lesson screen: accuracy, XP breakdown, time, words to review, and (when the run
// completed today's goal) the Celebration followed by the goal recap.
import { useEffect, useRef } from 'react'
import { playWord } from '../../lib/audio'
import { playSfx } from '../../lib/sfx'
import { useMastery, type MasteryRecord } from '../../lib/mastery'
import { useSettings } from '../../lib/settings'
import { useWeekly } from '../../lib/xp'
import type { Completion, DailyProgress } from '../../lib/goal'
import type { RunSummary } from '../../lib/lesson/runner'
import type { Word } from '../../lib/vocab'
import { Celebration } from '../Celebration'
import { GoalRecap } from '../DailyGoal'
import { movedUpView, wordsMovedUp } from '../masteryView'
import { goalLine } from '../progressModel'
import { Reading } from '../Reading'
import { CountUp, RunXp } from '../RunXp'
import { LESSON_FIX as FIX, LESSON_SUMMARY as T } from '../../lib/l10n/lesson'
import '../mastery.css'

const duration = (ms: number) => {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function Summary({ summary, partial, title, missed, completion, recap, startXp, endXp, onCloseCelebration, onDone, masteryBefore, autoTicked, onUndoTick }: {
  summary: RunSummary
  /** Left early: nothing is marked complete. */
  partial: boolean
  title: string
  missed: Word[]
  completion: Completion | null
  recap: DailyProgress | null
  /** Lifetime XP before the run, and after it was recorded (null until known). */
  startXp: number | null
  endXp: number | null
  onCloseCelebration: () => void
  onDone: () => void
  /** Mastery rows at the start of the run: when given, words whose level rose since are listed. */
  masteryBefore?: ReadonlyMap<string, MasteryRecord>
  /** The next lesson a flawless run added to the study list. */
  autoTicked?: { label: string; undone: boolean } | null
  onUndoTick?: () => void
}) {
  const { showXp, showWeekly, showMastery } = useSettings()
  const masteryNow = useMastery()
  const moved = showMastery && masteryBefore ? movedUpView(wordsMovedUp(masteryBefore, masteryNow)) : null
  const weekly = useWeekly()
  const weekXp = weekly?.totals.find((w) => w.isCurrent)?.xp ?? 0
  const done = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!completion) done.current?.focus() }, [completion])
  const sounded = useRef(false)
  useEffect(() => {
    if (partial || sounded.current) return
    sounded.current = true
    playSfx('complete')
  }, [partial])
  const b = summary.xpBreakdown
  // Lesson XP is only part of what a run earns (new words, the daily-goal cheer); the ledger has the real figure.
  const known = startXp !== null && endXp !== null
  const gained = known ? Math.max(0, endXp - startXp) : summary.xp
  const extra = known ? gained - summary.xp : 0
  const pct = Math.round(summary.accuracy * 100)
  // "Fixed 2 of 3 mistakes." once the run is finished (a run left early may not have reached the section).
  const fixes = !partial && summary.fixes.total > 0

  return (
    <section className="gl-summary" aria-labelledby="gl-sum-title">
      {completion && <Celebration completion={completion} onClose={onCloseCelebration} />}
      <h1 id="gl-sum-title">{partial ? T.endedEarly : T.complete}</h1>
      <p className="note">{title}{partial ? T.partialNote : ''}</p>

      <ul className={`gl-stats${showXp ? '' : ' two'}`}>
        <li><strong>{summary.graded ? `${pct}%` : '-'}</strong><span>{T.firstTry}</span></li>
        {showXp && <li><strong>{known ? <CountUp value={gained} /> : '…'}</strong><span>XP</span></li>}
        <li><strong>{duration(summary.durationMs)}</strong><span>{T.time}</span></li>
      </ul>

      {/* The details scroll by themselves; the title, the numbers and Done stay on screen. */}
      <div className="fit-scroll gl-summary-body">

      {showXp && <div className="panel">
        <h2>XP</h2>
        <dl className="gl-xp">
          <div><dt>{T.answers}</dt><dd>{b.answers}</dd></div>
          {summary.writing.xp > 0 && <div><dt>{T.writing}</dt><dd>+{summary.writing.xp}</dd></div>}
          {b.completion > 0 && <div><dt>{T.lessonComplete}</dt><dd>+{b.completion}</dd></div>}
          {b.flawless > 0 && <div><dt>{T.flawless}</dt><dd>+{b.flawless}</dd></div>}
          {b.repeatDiscount !== 0 && <div><dt>{T.repeat}</dt><dd>{b.repeatDiscount}</dd></div>}
          {extra > 0 && <div><dt>{T.extra}</dt><dd>+{extra}</dd></div>}
          <div className="gl-xp-total"><dt>{T.total}</dt><dd>{gained}</dd></div>
        </dl>
        {extra < 0 && <p className="note">{T.paused}</p>}
        {known && <RunXp startXp={startXp} endXp={endXp} />}
        {summary.heartsOff && <p className="note">{T.heartsOff}</p>}
      </div>}
      {showXp && showWeekly && weekly && weekly.goal !== null && !weekly.met && (
        <p className="note gl-weekly">{goalLine(weekXp, weekly.goal)}</p>
      )}
      {summary.writing.done + summary.writing.skipped > 0 && (
        <p className="note gl-writing" data-testid="writing-summary">
          {T.writingLine(summary.writing.done, summary.writing.done + summary.writing.skipped, summary.writing.qualified)}
        </p>
      )}

      {(summary.heartsEnabled || summary.skipped > 0 || fixes) && (
        <div className="panel">
          {fixes && <p className="note gl-fixed" data-testid="fix-summary">{FIX.fixed(summary.fixes.fixed, summary.fixes.total)}</p>}
          {summary.heartsEnabled && <p className="note">{T.heartsLeft(summary.heartsLeft, summary.mistakes % 2 === 1, summary.triesLeft)}</p>}
          {summary.skipped > 0 && <p className="note">{T.skipped(summary.skipped)}</p>}
        </div>
      )}

      {moved && (
        <div className="panel" data-testid="mastery-moved">
          <h2>{moved.heading}</h2>
          <ul className="gl-moved">
            {moved.items.map((it) => <li key={it.wordId}>{it.text.startsWith(it.hanzi) ? <><span lang="zh-TW">{it.hanzi}</span>{it.text.slice(it.hanzi.length)}</> : it.text}</li>)}
          </ul>
          {moved.total > moved.items.length && <p className="note small">{T.more(moved.total - moved.items.length)}</p>}
        </div>
      )}

      {missed.length > 0 && (
        <div className="panel">
          <h2>{T.review}</h2>
          <ul className="gl-missed">
            {missed.map((w) => (
              <li key={w.id}>
                <button type="button" className="play small" onClick={() => playWord(w)} aria-label={T.play(w.hanzi)}>▶</button>
                <span className="hanzi-sm" lang="zh-TW">{w.hanzi}</span>
                <Reading pinyin={w.pinyin} />
                <span className="gl-english">{w.english}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {autoTicked && (
        <p className="note gl-ticked" data-testid="auto-tick" role="status">
          {autoTicked.undone ? T.removed(autoTicked.label) : T.added(autoTicked.label)}
          {!autoTicked.undone && onUndoTick && <> <button type="button" className="ghost small" onClick={onUndoTick}>{T.undo}</button></>}
        </p>
      )}

      {recap && !completion && <GoalRecap progress={recap} />}
      </div>
      <div className="done-actions">
        <button ref={done} type="button" className="primary" onClick={onDone}>{T.done}</button>
      </div>
    </section>
  )
}
