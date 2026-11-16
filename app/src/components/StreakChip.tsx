import { useEffect, useState } from 'react'
import { streakNow } from '../lib/goal'
import { XP_CHANGED_EVENT } from '../lib/xp/events'
import { streakLabel } from './xpView'
import { tr } from '../lib/i18n'
import './streak.css'

/** The streak counter in the header, next to the brand. The goal and streak rules live in lib/goal.ts and lib/streak.ts. */
export function StreakChip() {
  const [s, setS] = useState<{ days: number; lit: boolean; freezes: number; best: number } | null>(null)
  useEffect(() => {
    let live = true
    const load = () => {
      streakNow(new Date()).then((v) => { if (live) setS({ days: v.streak, lit: v.todayCounts, freezes: v.freezes, best: v.best }) }).catch(() => {})
    }
    load()
    // A day can complete mid-session (the goal cheer fires this); the header follows.
    window.addEventListener(XP_CHANGED_EVENT, load)
    return () => { live = false; window.removeEventListener(XP_CHANGED_EVENT, load) }
  }, [])
  if (!s) return <span className="streak-chip" aria-hidden="true" />
  return (
    <span
      className={`streak-chip${s.lit ? ' lit' : ''}${s.days === 0 ? ' none' : ''}`} role="img" aria-label={streakLabel(s.days, s.lit, s.freezes)}
      title={tr(`Best streak: ${s.best} day${s.best === 1 ? '' : 's'}`, `最長連續：${s.best} 天`)} data-streak={s.days}
    >
      <span className="flame" aria-hidden="true">🔥</span>
      <span className="streak-days" aria-hidden="true">{s.days}</span>
    </span>
  )
}
