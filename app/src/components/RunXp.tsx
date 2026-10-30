import { useEffect, useRef, useState } from 'react'
import { levelFor } from '../lib/xp'
import { LevelUpCard } from './LevelUpCard'
import { claimLevelUpCard, levelFraction, prefersReducedMotion, runXpModel, startCountUp, xpBarModel } from './xpView'
import './xp.css'

/** A number that counts up on screen; assistive tech reads the final value only. Snaps with reduced motion. */
export function CountUp({ value }: { value: number }) {
  const reduced = prefersReducedMotion()
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (reduced) return
    return startCountUp(0, value, setShown)
  }, [value, reduced])
  return (
    <>
      <span aria-hidden="true">{reduced ? value : shown}</span>
      <span className="xp-sr">{value}</span>
    </>
  )
}

/** A fill that grows from `startAt` to `target` (0..1) after the first paint. */
function Fill({ startAt, target, reduced }: { startAt: number; target: number; reduced: boolean }) {
  const [grown, setW] = useState(startAt)
  const w = reduced ? target : grown
  useEffect(() => {
    if (reduced) return
    const frame = requestAnimationFrame(() => setW(target))
    return () => cancelAnimationFrame(frame)
  }, [target, reduced])
  return <span className="goal-step-bar xp-fill" aria-hidden="true"><span style={{ width: `${Math.round(w * 100)}%` }} /></span>
}

const FILL_MS = 1000

/**
 * Guided-lesson Summary: the level and bar, filling from where the run started to where it ended.
 * A level-up fills the old level, then shows the new one. The card and line only appear if the level truly rose.
 */
export function RunXp({ startXp, endXp }: { startXp: number; endXp: number }) {
  const reduced = prefersReducedMotion()
  const from = levelFor(startXp)
  const to = levelFor(endXp)
  const run = runXpModel(startXp, endXp, from, to)
  const [phase, setPhase] = useState<'before' | 'after'>(reduced || !run.leveledUp ? 'after' : 'before')
  const [card, setCard] = useState(false)
  // Claimed once per Summary, so a re-render (or Strict Mode) can't spend the session's single card twice.
  const claim = useRef<boolean | null>(null)
  if (claim.current === null) claim.current = run.leveledUp && claimLevelUpCard()

  useEffect(() => {
    if (!run.leveledUp) return
    const t1 = phase === 'before' ? setTimeout(() => setPhase('after'), FILL_MS + 100) : undefined
    const t2 = claim.current ? setTimeout(() => setCard(true), reduced ? 0 : FILL_MS + 400) : undefined
    return () => { clearTimeout(t1); clearTimeout(t2) }
  }, [run.leveledUp, phase, reduced])

  const lv = phase === 'before' ? from : to
  const m = xpBarModel(phase === 'before' ? startXp : endXp, lv)
  // The bar fills to the top of the old level first when the level rose.
  const target = phase === 'before' ? 1 : levelFraction(to)
  const startAt = phase === 'before' || !run.leveledUp ? levelFraction(from) : 0

  return (
    <div className="xp-run">
      <div className="xp-row">
        <strong className="xp-level">{m.heading}</strong>
        <span className="xp-detail">{m.detail}</span>
      </div>
      <div
        className="xp-track"
        role="progressbar"
        aria-label="Progress to the next level"
        aria-valuemin={0}
        aria-valuemax={xpBarModel(endXp, to).max}
        aria-valuenow={xpBarModel(endXp, to).now}
        aria-valuetext={xpBarModel(endXp, to).valueText}
      >
        <Fill key={phase} startAt={startAt} target={target} reduced={reduced} />
      </div>
      {run.leveledUp && phase === 'after' && <p className="xp-levelup-line">Level up! You reached level {to.level}, {to.tier}.</p>}
      <div className="xp-live" aria-live="polite">
        {card && <LevelUpCard from={from} to={to} onClose={() => setCard(false)} />}
      </div>
    </div>
  )
}
