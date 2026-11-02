import { useSettings } from '../lib/settings'
import { levelFor, useLifetimeXp } from '../lib/xp'
import { AnimatedBar } from './AnimatedBar'
import { xpBarModel } from './xpView'
import './xp.css'

/** Home: one compact card with the level, its title and progress to the next level. Hidden by the "Show XP and levels" setting. */
export function XpBar({ onOpenProgress }: { onOpenProgress?: () => void } = {}) {
  const { showXp } = useSettings()
  const xp = useLifetimeXp()
  if (!showXp) return null
  if (xp === null) return <div className="panel xp-card xp-loading" aria-busy="true" />
  const m = xpBarModel(xp, levelFor(xp))
  return (
    <section className="panel xp-card" aria-label="Level and XP">
      <div className="xp-row">
        <strong className="xp-level">{m.heading}</strong>
        <span className="xp-detail">{m.detail}</span>
        {onOpenProgress && <button type="button" className="xp-more" onClick={onOpenProgress}>Progress</button>}
      </div>
      <div
        className="xp-track"
        role="progressbar"
        aria-label="Progress to the next level"
        aria-valuemin={0}
        aria-valuemax={m.max}
        aria-valuenow={m.now}
        aria-valuetext={m.valueText}
      >
        <AnimatedBar id="xp:level" value={m.fraction} className="xp-fill" />
      </div>
    </section>
  )
}
