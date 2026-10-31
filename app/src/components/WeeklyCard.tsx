import { updateSettings, useSettings } from '../lib/settings'
import { WEEKLY_PRESETS, goalFraction, useWeekly } from '../lib/xp'
import { AnimatedBar } from './AnimatedBar'
import { dateKey, formatXp, weeklyCardKind, type WeekLike } from './progressModel'
import './xp.css'
import './progress.css'

/** Home, under the XP bar: this week toward the weekly goal, one calm line once it is met, or a one-time offer to set one. */
export function WeeklyCard({ onOpenProgress }: { onOpenProgress: () => void }) {
  const { showXp, showWeekly } = useSettings()
  const weekly = useWeekly()
  if (!showXp || !showWeekly || !weekly) return null
  const kind = weeklyCardKind(weekly)
  const totals = weekly.totals as WeekLike[]
  const current = totals.find((w) => w.isCurrent)
  const weekKey = current ? dateKey(current.start) : ''

  if (kind === 'hidden') return null

  if (kind === 'prompt') {
    if (!weekly.promptGoal) return null
    return (
      <section className="panel weekly-card weekly-prompt" aria-label="Weekly goal">
        <p><strong className="weekly-title">Set a weekly goal?</strong></p>
        <p className="weekly-detail">{WEEKLY_PRESETS.map((p) => `${p.name} ${formatXp(p.xp)}`).join(' · ')}</p>
        <div className="weekly-actions">
          <button type="button" className="pv-link" onClick={onOpenProgress}>Choose</button>
          <button type="button" className="pv-link" onClick={() => updateSettings({ weeklyPromptDismissed: weekKey })}>Not now</button>
        </div>
      </section>
    )
  }

  const goal = weekly.goal as number
  const xp = current?.xp ?? 0
  if (kind === 'met') {
    return (
      <section className="panel weekly-card met" aria-label="Weekly goal">
        <div className="weekly-row">
          <strong className="weekly-title">Weekly goal met</strong>
          <button type="button" className="pv-link" onClick={onOpenProgress}>Progress</button>
        </div>
      </section>
    )
  }
  const shown = Math.min(xp, goal)
  return (
    <section className="panel weekly-card" aria-label="Weekly goal">
      <div className="weekly-row">
        <strong className="weekly-title">This week {formatXp(xp)} / {formatXp(goal)} XP</strong>
        <button type="button" className="pv-link" onClick={onOpenProgress}>Progress</button>
      </div>
      <div className="xp-track" role="progressbar" aria-label="Progress toward the weekly goal" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={shown} aria-valuetext={`${formatXp(shown)} of ${formatXp(goal)} XP this week`}>
        <AnimatedBar id="xp:week" value={goalFraction(xp, goal)} className="xp-fill" />
      </div>
    </section>
  )
}
