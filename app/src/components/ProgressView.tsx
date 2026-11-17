import { tr } from '../lib/i18n'
import { useSettings } from '../lib/settings'
import { useWeekly } from '../lib/xp'
import {
  barChartModel, chartSummary, compareLine, dateKey, formatXp, lineChartModel, paceLabel,
  pointsAttr, recapText, tableRows, weekLabel, weekName, type WeekLike,
} from './progressModel'
import { MasterySection } from './MasterySection'
import { TocflSection } from './TocflSection'
import { SETTINGS_FOCUS_KEY } from './settingsFocus'
import { XpBar } from './XpBar'
import './xp.css'
import './progress.css'

function Bests({ bests }: { bests: { bestDayXp: number; bestDayDate: string | Date | null; bestWeekXp: number; bestWeekStart: string | Date | null } }) {
  const day = bests.bestDayXp > 0 && bests.bestDayDate
  const week = bests.bestWeekXp > 0 && bests.bestWeekStart
  return (
    <section className="panel pv-panel" aria-labelledby="pv-bests">
      <h2 id="pv-bests" className="pv-h">{tr('Personal bests', '個人最佳紀錄')}</h2>
      <dl className="pv-bests">
        <div>
          <dt>{tr('Best day', '最佳單日')}</dt>
          <dd>{day ? <><strong>{formatXp(bests.bestDayXp)} XP</strong><span>{weekLabel(dateKey(bests.bestDayDate as string | Date))}</span></> : <span>{tr('Not yet', '還沒有')}</span>}</dd>
        </div>
        <div>
          <dt>{tr('Best week', '最佳單週')}</dt>
          <dd>{week ? <><strong>{formatXp(bests.bestWeekXp)} XP</strong><span>{tr(`week of ${weekLabel(dateKey(bests.bestWeekStart as string | Date))}`, `${weekLabel(dateKey(bests.bestWeekStart as string | Date))}那週`)}</span></> : <span>{tr('Not yet', '還沒有')}</span>}</dd>
        </div>
      </dl>
    </section>
  )
}

function GoalSection({ goal, xp, met, onChange }: { goal: number | null; xp: number; met: boolean; onChange: () => void }) {
  return (
    <section className="panel pv-panel" aria-labelledby="pv-goal">
      <h2 id="pv-goal" className="pv-h">{tr('Weekly goal', '每週目標')}</h2>
      {goal === null ? (
        <p className="note small">{tr('Pick an amount of XP to aim for each week. It is only a guide, and you can change or turn it off any time.', '選一個每週想達到的 XP。這只是參考，隨時都可以更改或關閉。')}</p>
      ) : (
        <p className="pv-goal-line" data-testid="pv-goal-line">
          {met ? tr('Weekly goal met', '本週目標達成') : <>{tr('This week', '本週')} <strong>{formatXp(xp)}</strong> / {formatXp(goal)} XP</>}
        </p>
      )}
      <p className="note small"><button type="button" className="pv-link pv-goal-change" onClick={onChange}>{goal === null ? tr('Set a weekly goal', '設定每週目標') : tr('Change your goal', '更改目標')}</button></p>
    </section>
  )
}

function Compare({ totals, thisWeek, expectedByNow, state, dayIndex }: { totals: WeekLike[]; thisWeek: WeekLike | undefined; expectedByNow: number | null; state: 'warming-up' | 'on-pace' | 'beating'; dayIndex: number }) {
  const m = lineChartModel(thisWeek, totals, dayIndex)
  const b = m.box
  const xp = thisWeek?.xp ?? 0
  return (
    <section className="panel pv-panel" aria-labelledby="pv-compare">
      <h2 id="pv-compare" className="pv-h">{tr('This week and your usual week', '本週和你平常的一週')}</h2>
      <p className="pv-compare-line">{compareLine(xp, expectedByNow)}</p>
      <p className="pv-pace"><span className="pv-pace-label" data-pace={state}>{paceLabel(state)}</span></p>
      <figure className="pv-figure">
        <svg viewBox={`0 0 ${b.width} ${b.height}`} className="pv-svg" role="img" aria-label={tr(`Running XP total by weekday. ${m.mineLabel}.${m.usualLabel ? ` ${m.usualLabel}.` : ''}`, `每天累計的 XP。${m.mineLabel}。${m.usualLabel ? `${m.usualLabel}。` : ''}`)} data-chart="compare">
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
          <span><i className="pv-key mine" aria-hidden="true" /> {tr('This week (solid)', '本週（實線）')}</span>
          {m.usual && <span><i className="pv-key usual" aria-hidden="true" /> {tr('Your usual week, 4-week average (dashed)', '你平常的一週，4 週平均（虛線）')}</span>}
        </figcaption>
      </figure>
      {!m.usual && <p className="note small">{tr('Your usual week appears here after your first full week.', '過完第一個完整的一週後，這裡會顯示你平常的一週。')}</p>}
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
      <h2 id="pv-history" className="pv-h">{tr(`Last ${weeks.length} weeks`, `最近 ${weeks.length} 週`)}</h2>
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
              <text className={`pv-tick${bar.current ? ' now' : ''}`} x={bar.cx} y={b.height - b.bottom + 14} textAnchor="middle">{bar.current ? tr('Now', '本週') :bar.label.replace(/ /, ' ')}</text>
            </g>
          ))}
          {m.goalY !== null && (
            <g>
              <line className="pv-goal-rule" x1={b.left} x2={b.width - b.right} y1={m.goalY} y2={m.goalY} />
              <text className="pv-goal-text" x={b.width - b.right} y={m.goalY - 4} textAnchor="end">{tr('Goal', '目標')} {formatXp(goal as number)}</text>
            </g>
          )}
        </svg>
        <figcaption className="pv-legend">
          <span><i className="pv-key bar" aria-hidden="true" /> {tr('Past weeks', '過去幾週')}</span>
          <span><i className="pv-key bar-now" aria-hidden="true" /> {tr('This week, so far (outlined, labelled Now)', '本週到目前為止（外框，標示「本週」）')}</span>
          {goal !== null && <span><i className="pv-key goal" aria-hidden="true" /> {tr('Weekly goal (dashed)', '每週目標（虛線）')}</span>}
        </figcaption>
      </figure>
      <div className="pv-sr"><table data-table="weeks">
        <caption>{summary}</caption>
        <thead><tr><th scope="col">{tr('Week', '週')}</th><th scope="col">XP</th><th scope="col">{tr('Days studied', '學習天數')}</th><th scope="col">{tr('Note', '備註')}</th></tr></thead>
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
      <section className="progress-view" aria-label={tr('Progress', '進度')}>
        <div className="panel pv-panel">
          <p className="note">{tr('XP and levels are hidden. You can show them again with “Show XP and levels” in Settings.', 'XP 和等級已隱藏。可以在設定裡用「顯示 XP 和等級」再打開。')}</p>
          <button type="button" className="secondary" onClick={onOpenSettings}>{tr('Open Settings', '打開設定')}</button>
        </div>
        {showMastery && <TocflSection />}
        {showMastery && <MasterySection />}
      </section>
    )
  }

  const totals: WeekLike[] = weekly?.totals ?? []
  const thisWeek = totals.find((w) => w.isCurrent)
  const goal = weekly?.goal ?? null
  const showGoal = showWeekly && !!weekly

  return (
    <section className="progress-view pv-fit" aria-label={tr('Progress', '進度')}>
      <XpBar showLifetime />
      {/* One screen: the XP box stays; everything else scrolls in its own box. */}
      <div className="fit-scroll pv-scroll">
      {weekly && <Bests bests={weekly.bests} />}
      {showMastery && <TocflSection />}
      {showMastery && <MasterySection />}
      {showGoal && weekly && (
        <GoalSection goal={goal} xp={thisWeek?.xp ?? 0} met={weekly.met} onChange={changeGoal} />
      )}
      {!showWeekly && (
        <div className="panel pv-panel">
          <h2 className="pv-h">{tr('Weekly goal', '每週目標')}</h2>
          <p className="note">{tr('The weekly goal is hidden. Turn on “Show weekly goal” in Settings to use it.', '每週目標已隱藏。在設定裡打開「顯示每週目標」就能使用。')}</p>
          <button type="button" className="secondary" onClick={onOpenSettings}>{tr('Open Settings', '打開設定')}</button>
        </div>
      )}
      {showGoal && weekly && <Compare totals={totals} thisWeek={thisWeek} expectedByNow={weekly.compare.expectedByNow} state={weekly.compare.state} dayIndex={weekly.compare.dayIndex} />}
      {weekly && totals.length > 0 && <History weeks={totals} goal={showWeekly ? goal : null} />}
      {showGoal && weekly?.recap && <p className="panel pv-panel pv-recap" data-testid="pv-recap">{recapText(weekly.recap)}</p>}
      </div>
    </section>
  )
}
