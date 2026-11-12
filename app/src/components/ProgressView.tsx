import { useSettings } from '../lib/settings'
import { useWeekly } from '../lib/xp'
import {
  barChartModel, chartSummary, compareLine, dateKey, formatXp, lineChartModel, paceLabel,
  pointsAttr, recapText, tableRows, weekLabel, weekName, type WeekLike,
} from './progressModel'
import { MasterySection } from './MasterySection'
import { SETTINGS_FOCUS_KEY } from './settingsFocus'
import { XpBar } from './XpBar'
import './xp.css'
import './progress.css'

function Bests({ bests }: { bests: { bestDayXp: number; bestDayDate: string | Date | null; bestWeekXp: number; bestWeekStart: string | Date | null } }) {
  const day = bests.bestDayXp > 0 && bests.bestDayDate
  const week = bests.bestWeekXp > 0 && bests.bestWeekStart
  return (
    <section className="panel pv-panel" aria-labelledby="pv-bests">
      <h2 id="pv-bests" className="pv-h">Personal bests</h2>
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

function GoalSection({ goal, xp, met, onChange }: { goal: number | null; xp: number; met: boolean; onChange: () => void }) {
  return (
    <section className="panel pv-panel" aria-labelledby="pv-goal">
      <h2 id="pv-goal" className="pv-h">Weekly goal</h2>
      {goal === null ? (
        <p className="note small">Pick an amount of XP to aim for each week. It is only a guide, and you can change or turn it off any time.</p>
      ) : (
        <p className="pv-goal-line" data-testid="pv-goal-line">
          {met ? 'Weekly goal met' : <>This week <strong>{formatXp(xp)}</strong> / {formatXp(goal)} XP</>}
        </p>
      )}
      <p className="note small"><button type="button" className="pv-link pv-goal-change" onClick={onChange}>{goal === null ? 'Set a weekly goal' : 'Change your goal'}</button></p>
    </section>
  )
}

function Compare({ totals, thisWeek, expectedByNow, state, dayIndex }: { totals: WeekLike[]; thisWeek: WeekLike | undefined; expectedByNow: number | null; state: 'warming-up' | 'on-pace' | 'beating'; dayIndex: number }) {
  const m = lineChartModel(thisWeek, totals, dayIndex)
  const b = m.box
  const xp = thisWeek?.xp ?? 0
  return (
    <section className="panel pv-panel" aria-labelledby="pv-compare">
      <h2 id="pv-compare" className="pv-h">This week and your usual week</h2>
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
      <h2 id="pv-history" className="pv-h">Last {weeks.length} weeks</h2>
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
  const weekly = useWeekly()
  // The weekly goal control lives in Settings > Daily goal and reminders; this opens it there.
  const changeGoal = () => { try { sessionStorage.setItem(SETTINGS_FOCUS_KEY, 'weekly-goal') } catch { /* it just opens Settings */ } onOpenSettings() }

  if (!showXp) {
    return (
      <section className="progress-view" aria-label="Progress">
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
  const goal = weekly?.goal ?? null
  const showGoal = showWeekly && !!weekly

  return (
    <section className="progress-view pv-fit" aria-label="Progress">
      <XpBar showLifetime />
      {/* One screen: the XP box stays; everything else scrolls in its own box. */}
      <div className="fit-scroll pv-scroll">
      {weekly && <Bests bests={weekly.bests} />}
      {showMastery && <MasterySection />}
      {showGoal && weekly && (
        <GoalSection goal={goal} xp={thisWeek?.xp ?? 0} met={weekly.met} onChange={changeGoal} />
      )}
      {!showWeekly && (
        <div className="panel pv-panel">
          <h2 className="pv-h">Weekly goal</h2>
          <p className="note">The weekly goal is hidden. Turn on “Show weekly goal” in Settings to use it.</p>
          <button type="button" className="secondary" onClick={onOpenSettings}>Open Settings</button>
        </div>
      )}
      {showGoal && weekly && <Compare totals={totals} thisWeek={thisWeek} expectedByNow={weekly.compare.expectedByNow} state={weekly.compare.state} dayIndex={weekly.compare.dayIndex} />}
      {weekly && totals.length > 0 && <History weeks={totals} goal={showWeekly ? goal : null} />}
      {showGoal && weekly?.recap && <p className="panel pv-panel pv-recap" data-testid="pv-recap">{recapText(weekly.recap)}</p>}
      </div>
    </section>
  )
}
