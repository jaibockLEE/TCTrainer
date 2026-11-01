import { useState } from 'react'
import { setWeeklyGoal, updateSettings, useSettings } from '../lib/settings'
import { WEEKLY_PRESETS, goalFraction, levelFor, useLifetimeXp, useWeekly } from '../lib/xp'
import { AnimatedBar } from './AnimatedBar'
import {
  GOAL_MAX, GOAL_MIN, GOAL_STEP, barChartModel, chartSummary, compareLine, dateKey, formatXp, lineChartModel, paceLabel,
  parseCustomGoal, pointsAttr, presetFor, recapText, tableRows, weekLabel, weekName, type WeekLike,
} from './progressModel'
import { MasterySection } from './MasterySection'
import { xpBarModel } from './xpView'
import './xp.css'
import './progress.css'

/** Level, tier and lifetime XP: the same bar as the Home card. */
function LevelSection({ xp }: { xp: number }) {
  const m = xpBarModel(xp, levelFor(xp))
  return (
    <section className="panel pv-panel" aria-labelledby="pv-level">
      <h3 id="pv-level" className="pv-h">Level</h3>
      <div className="xp-row">
        <strong className="xp-level">{m.heading}</strong>
        <span className="xp-detail">{m.detail}</span>
      </div>
      <div className="xp-track" role="progressbar" aria-label="Progress to the next level" aria-valuemin={0} aria-valuemax={m.max} aria-valuenow={m.now} aria-valuetext={m.valueText}>
        <AnimatedBar id="xp:level" value={m.fraction} className="xp-fill" />
      </div>
      <p className="pv-total">Lifetime XP <strong>{formatXp(xp)}</strong></p>
    </section>
  )
}

function Bests({ bests }: { bests: { bestDayXp: number; bestDayDate: string | Date | null; bestWeekXp: number; bestWeekStart: string | Date | null } }) {
  const day = bests.bestDayXp > 0 && bests.bestDayDate
  const week = bests.bestWeekXp > 0 && bests.bestWeekStart
  return (
    <section className="panel pv-panel" aria-labelledby="pv-bests">
      <h3 id="pv-bests" className="pv-h">Personal bests</h3>
      <dl className="pv-bests">
        <div>
          <dt>Best day</dt>
          <dd>{day ? <><strong>{formatXp(bests.bestDayXp)} XP</strong><span>{weekLabel(dateKey(bests.bestDayDate as string | Date))}</span></> : <span>Not yet</span>}</dd>
        </div>
        <div>
          <dt>Best week</dt>
          <dd>{week ? <><strong>{formatXp(bests.bestWeekXp)} XP</strong><span>week of {weekLabel(dateKey(bests.bestWeekStart as string | Date))}</span></> : <span>Not yet</span>}</dd>
        </div>
      </dl>
    </section>
  )
}

/** Goal chooser: the three presets, a custom amount, and "Turn off". */
function GoalPicker({ goal, suggestion, weekKey, offer }: { goal: number | null; suggestion: number | null; weekKey: string; offer: boolean }) {
  const [custom, setCustom] = useState(false)
  const [text, setText] = useState(goal ? String(goal) : '')
  const chosen = presetFor(goal, WEEKLY_PRESETS)
  const parsed = parseCustomGoal(text)
  const suggestedPreset = suggestion === null ? null : presetFor(suggestion, WEEKLY_PRESETS)
  const showCustomOn = custom || (goal !== null && chosen === null)
  return (
    <div className="pv-goal-picker">
      <div className="pv-presets" role="group" aria-label="Weekly goal">
        {WEEKLY_PRESETS.map((p) => {
          const on = goal === p.xp
          const sug = !on && suggestedPreset === p.id && goal === null
          return (
            <button
              key={p.id} type="button" className={`pv-preset${on ? ' on' : ''}${sug ? ' suggested' : ''}`}
              aria-pressed={on} data-preset={p.id}
              onClick={() => { setCustom(false); setWeeklyGoal(p.xp) }}
            >
              <span className="pv-preset-name">{p.name}</span>
              <span className="pv-preset-xp">{formatXp(p.xp)}</span>
              {on && <span className="pv-tag">Chosen</span>}
              {sug && <span className="pv-tag">Suggested</span>}
            </button>
          )
        })}
        <button type="button" className={`pv-preset${showCustomOn ? ' on' : ''}`} aria-pressed={showCustomOn} data-preset="custom" onClick={() => setCustom(true)}>
          <span className="pv-preset-name">Custom</span>
          <span className="pv-preset-xp">{chosen === null && goal !== null ? formatXp(goal) : '…'}</span>
        </button>
      </div>
      {suggestion !== null && suggestedPreset === null && goal === null && (
        <p className="note small">Based on your recent weeks, about {formatXp(suggestion)} XP would suit you. <button type="button" className="pv-link" onClick={() => setWeeklyGoal(suggestion)}>Use {formatXp(suggestion)}</button></p>
      )}
      {showCustomOn && (
        <form className="pv-custom" noValidate onSubmit={(e) => { e.preventDefault(); if (parsed !== null) setWeeklyGoal(parsed) }}>
          <label>
            Weekly XP ({formatXp(GOAL_MIN)} to {formatXp(GOAL_MAX)})
            <input type="number" inputMode="numeric" min={GOAL_MIN} max={GOAL_MAX} step={GOAL_STEP} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <button type="submit" className="secondary" disabled={parsed === null}>Set goal</button>
          {parsed !== null && String(parsed) !== text.trim() && <span className="note small">Will be set to {formatXp(parsed)} XP</span>}
        </form>
      )}
      <div className="pv-goal-actions">
        {goal !== null && <button type="button" className="pv-link" onClick={() => { setCustom(false); setText(''); setWeeklyGoal(null) }}>Turn off</button>}
        {goal === null && offer && <button type="button" className="pv-link" onClick={() => updateSettings({ weeklyPromptDismissed: weekKey })}>Not now</button>}
      </div>
    </div>
  )
}

function GoalSection({ goal, xp, suggestion, weekKey, met }: { goal: number | null; xp: number; suggestion: number | null; weekKey: string; met: boolean }) {
  return (
    <section className="panel pv-panel" aria-labelledby="pv-goal">
      <h3 id="pv-goal" className="pv-h">Weekly goal</h3>
      {goal === null ? (
        <p className="note small">Pick an amount of XP to aim for each week. It is only a guide, and you can change or turn it off any time.</p>
      ) : (
        <>
          <p className="pv-goal-line" data-testid="pv-goal-line">
            {met ? 'Weekly goal met' : <>This week <strong>{formatXp(xp)}</strong> / {formatXp(goal)} XP</>}
          </p>
          <div className="xp-track" role="progressbar" aria-label="Progress toward the weekly goal" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={Math.min(xp, goal)} aria-valuetext={`${formatXp(Math.min(xp, goal))} of ${formatXp(goal)} XP this week`}>
            <AnimatedBar id="xp:week" value={goalFraction(xp, goal)} className="xp-fill" />
          </div>
        </>
      )}
      <GoalPicker goal={goal} suggestion={suggestion} weekKey={weekKey} offer={goal === null} />
    </section>
  )
}

function Compare({ totals, thisWeek, expectedByNow, state, dayIndex }: { totals: WeekLike[]; thisWeek: WeekLike | undefined; expectedByNow: number | null; state: 'warming-up' | 'on-pace' | 'beating'; dayIndex: number }) {
  const m = lineChartModel(thisWeek, totals, dayIndex)
  const b = m.box
  const xp = thisWeek?.xp ?? 0
  return (
    <section className="panel pv-panel" aria-labelledby="pv-compare">
      <h3 id="pv-compare" className="pv-h">This week and your usual week</h3>
      <p className="pv-compare-line">{compareLine(xp, expectedByNow)}</p>
      <p className="pv-pace"><span className="pv-pace-label" data-pace={state}>{paceLabel(state)}</span></p>
      <figure className="pv-figure">
        <svg viewBox={`0 0 ${b.width} ${b.height}`} className="pv-svg" role="img" aria-label={`Running XP total by weekday. ${m.mineLabel}.${m.usualLabel ? ` ${m.usualLabel}.` : ''}`} data-chart="compare">
          {m.ticks.map((t) => (
            <g key={t.value}>
              <line className="pv-grid" x1={b.left} x2={b.width - b.right} y1={t.y} y2={t.y} />
              <text className="pv-tick" x={b.left - 6} y={t.y} textAnchor="end" dominantBaseline="middle">{t.label}</text>
            </g>
          ))}
          {m.xLabels.map((l) => <text key={l.label} className="pv-tick" x={l.x} y={b.height - b.bottom + 16} textAnchor="middle">{l.label}</text>)}
          {m.usual && <polyline className="pv-line usual" points={pointsAttr(m.usual)} />}
          {m.mine.length > 1 && <polyline className="pv-line mine" points={pointsAttr(m.mine)} />}
          {m.now && <circle className="pv-dot" cx={m.now.x} cy={m.now.y} r={4.5} />}
        </svg>
        <figcaption className="pv-legend">
          <span><i className="pv-key mine" aria-hidden="true" /> This week (solid)</span>
          {m.usual && <span><i className="pv-key usual" aria-hidden="true" /> Your usual week, 4-week average (dashed)</span>}
        </figcaption>
      </figure>
      {!m.usual && <p className="note small">Your usual week appears here after your first full week.</p>}
    </section>
  )
}

function History({ weeks, goal }: { weeks: WeekLike[]; goal: number | null }) {
  const m = barChartModel(weeks, goal)
  const b = m.box
  const rows = tableRows(weeks, goal)
  const summary = chartSummary(weeks, goal)
  return (
    <section className="panel pv-panel" aria-labelledby="pv-history">
      <h3 id="pv-history" className="pv-h">Last {weeks.length} weeks</h3>
      <figure className="pv-figure">
        <svg viewBox={`0 0 ${b.width} ${b.height}`} className="pv-svg" role="img" aria-label={summary} data-chart="weeks" data-weeks={weeks.length}>
          {m.ticks.map((t) => (
            <g key={t.value}>
              <line className="pv-grid" x1={b.left} x2={b.width - b.right} y1={t.y} y2={t.y} />
              <text className="pv-tick" x={b.left - 6} y={t.y} textAnchor="end" dominantBaseline="middle">{t.label}</text>
            </g>
          ))}
          {m.bars.map((bar, i) => (
            <g key={weeks[i] ? weekName(weeks[i].start) : i}>
              <rect className={`pv-bar${bar.current ? ' current' : ''}`} x={bar.x} y={bar.y} width={bar.width} height={bar.height} rx={3} data-bar={i} />
              {bar.current && bar.xp > 0 && <text className="pv-value" x={bar.cx} y={bar.y - 4} textAnchor="middle">{formatXp(bar.xp)}</text>}
              <text className={`pv-tick${bar.current ? ' now' : ''}`} x={bar.cx} y={b.height - b.bottom + 14} textAnchor="middle">{bar.current ? 'Now' : bar.label.replace(/ /, ' ')}</text>
            </g>
          ))}
          {m.goalY !== null && (
            <g>
              <line className="pv-goal-rule" x1={b.left} x2={b.width - b.right} y1={m.goalY} y2={m.goalY} />
              <text className="pv-goal-text" x={b.width - b.right} y={m.goalY - 4} textAnchor="end">Goal {formatXp(goal as number)}</text>
            </g>
          )}
        </svg>
        <figcaption className="pv-legend">
          <span><i className="pv-key bar" aria-hidden="true" /> Past weeks</span>
          <span><i className="pv-key bar-now" aria-hidden="true" /> This week, so far (outlined, labelled Now)</span>
          {goal !== null && <span><i className="pv-key goal" aria-hidden="true" /> Weekly goal (dashed)</span>}
        </figcaption>
      </figure>
      <div className="pv-sr"><table data-table="weeks">
        <caption>{summary}</caption>
        <thead><tr><th scope="col">Week</th><th scope="col">XP</th><th scope="col">Days studied</th><th scope="col">Note</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.week}><th scope="row">{r.week}</th><td>{r.xp}</td><td>{r.activeDays}</td><td>{r.note}</td></tr>)}
        </tbody>
      </table></div>
    </section>
  )
}

export function ProgressView({ onOpenSettings }: { onOpenSettings: () => void }) {
  const { showXp, showWeekly, showMastery } = useSettings()
  const lifetime = useLifetimeXp()
  const weekly = useWeekly()

  if (!showXp) {
    return (
      <section className="progress-view" aria-labelledby="pv-title">
        <h2 id="pv-title">Progress</h2>
        <div className="panel pv-panel">
          <p className="note">XP and levels are hidden. You can show them again with “Show XP and levels” in Settings.</p>
          <button type="button" className="secondary" onClick={onOpenSettings}>Open Settings</button>
        </div>
        {showMastery && <MasterySection />}
      </section>
    )
  }

  const totals: WeekLike[] = weekly?.totals ?? []
  const thisWeek = totals.find((w) => w.isCurrent)
  const weekKey = thisWeek ? dateKey(thisWeek.start) : ''
  const goal = weekly?.goal ?? null
  const showGoal = showWeekly && !!weekly

  return (
    <section className="progress-view" aria-labelledby="pv-title">
      <h2 id="pv-title">Progress</h2>
      {lifetime === null ? <div className="panel xp-loading" aria-busy="true" /> : <LevelSection xp={lifetime} />}
      {weekly && <Bests bests={weekly.bests} />}
      {showMastery && <MasterySection />}
      {showGoal && weekly && (
        <GoalSection goal={goal} xp={thisWeek?.xp ?? 0} suggestion={weekly.suggestion} weekKey={weekKey} met={weekly.met} />
      )}
      {!showWeekly && (
        <div className="panel pv-panel">
          <h3 className="pv-h">Weekly goal</h3>
          <p className="note">The weekly goal is hidden. Turn on “Show weekly goal” in Settings to use it.</p>
          <button type="button" className="secondary" onClick={onOpenSettings}>Open Settings</button>
        </div>
      )}
      {showGoal && weekly && <Compare totals={totals} thisWeek={thisWeek} expectedByNow={weekly.compare.expectedByNow} state={weekly.compare.state} dayIndex={weekly.compare.dayIndex} />}
      {weekly && totals.length > 0 && <History weeks={totals} goal={showWeekly ? goal : null} />}
      {showGoal && weekly?.recap && <p className="panel pv-panel pv-recap" data-testid="pv-recap">{recapText(weekly.recap)}</p>}
    </section>
  )
}
