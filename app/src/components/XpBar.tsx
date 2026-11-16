import { useEffect, useState } from 'react'
import { tr } from '../lib/i18n'
import { lastShown } from '../lib/barMemory'
import { useSettings } from '../lib/settings'
import { levelFor, useLifetimeXp, useWeekly } from '../lib/xp'
import { AnimatedBar } from './AnimatedBar'
import { formatXp } from './progressModel'
import { ringModel, weekBoxModel, xpBarModel } from './xpView'
import './xp.css'

const R = 30
const CIRC = 2 * Math.PI * R

/** The level as a number inside a ring that fills as the next level gets closer. The ring is the progressbar. */
function LevelRing({ xp }: { xp: number }) {
  const lv = levelFor(xp)
  const m = ringModel(xp, lv)
  const target = Math.round(m.fraction * 100)
  const [shown, setShown] = useState(() => lastShown.get('xp:ring') ?? 0)
  useEffect(() => {
    lastShown.set('xp:ring', target)
    const frame = requestAnimationFrame(() => setShown(target))
    return () => cancelAnimationFrame(frame)
  }, [target])
  return (
    <div
      className="xp-ring" role="progressbar" aria-label={tr('Progress to the next level', '升到下一級的進度')}
      aria-valuemin={0} aria-valuemax={m.max} aria-valuenow={m.now} aria-valuetext={m.valueText}
    >
      <svg viewBox="0 0 72 72" aria-hidden="true" focusable="false">
        <circle className="xp-ring-track" cx="36" cy="36" r={R} />
        <circle
          className="xp-ring-fill" cx="36" cy="36" r={R} transform="rotate(-90 36 36)"
          strokeDasharray={CIRC.toFixed(2)} strokeDashoffset={(CIRC * (1 - shown / 100)).toFixed(2)}
        />
      </svg>
      <span className="xp-ring-num" aria-hidden="true">{m.level}</span>
    </div>
  )
}

/** The week as a straight bar: toward the chosen goal, or against a suggestion when there is none. */
function WeekPart({ onOpenProgress }: { onOpenProgress?: () => void }) {
  const { showWeekly } = useSettings()
  const weekly = useWeekly()
  if (!showWeekly) return null
  if (!weekly) return <div className="xp-week" aria-busy="true"><span className="xp-week-label">{tr('This week', '本週')}</span></div>
  const cur = weekly.totals.find((w) => w.isCurrent)
  const w = weekBoxModel(cur?.xp ?? 0, weekly.goal, weekly.suggestion)
  return (
    <div className={`xp-week ${w.kind}`} data-week={w.kind}>
      <strong className="xp-week-label">{w.label}</strong>
      <div className="xp-track" role="progressbar" aria-label={w.kind === 'open' ? tr('This week compared with a suggested goal', '本週和建議目標的比較') : tr('Progress toward the weekly goal', '每週目標的進度')} aria-valuemin={0} aria-valuemax={w.max} aria-valuenow={w.now} aria-valuetext={w.valueText}>
        <AnimatedBar id="xp:week" value={w.fraction ?? 0} className="xp-fill" />
      </div>
      {w.hint && (
        <p className="xp-week-hint">
          {w.hint}{onOpenProgress && <> <button type="button" className="xp-more" onClick={onOpenProgress}>{tr('Set a goal', '設定目標')}</button></>}
        </p>
      )}
    </div>
  )
}

/**
 * The one XP box (Study and Progress tabs): the level as a number in a ring on the left, this week's XP as a bar on the
 * right, and a calm line under the level. Hidden by the "Show XP and levels" setting; the weekly part by "Show weekly goal".
 */
export function XpBar({ onOpenProgress, showLifetime = false }: { onOpenProgress?: () => void; showLifetime?: boolean } = {}) {
  const { showXp } = useSettings()
  const xp = useLifetimeXp()
  if (!showXp) return null
  if (xp === null) return <div className="panel xp-card xp-loading" aria-busy="true" />
  const m = xpBarModel(xp, levelFor(xp))
  const tier = m.heading.split(' · ')[1] ?? ''
  return (
    <section className="panel xp-card" aria-label={tr('Level and weekly XP', '等級和本週 XP')}>
      <div className="xp-box">
        <LevelRing xp={xp} />
        <div className="xp-side">
          <WeekPart onOpenProgress={onOpenProgress} />
          <p className="xp-detail"><strong>{tier}</strong> · {m.detail}</p>
        </div>
      </div>
      {showLifetime && <p className="pv-total">{tr("Lifetime XP", "累計 XP")} <strong>{formatXp(xp)}</strong></p>}
    </section>
  )
}
