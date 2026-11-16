import { useState } from 'react'
import { setWeeklyGoal, updateSettings, useSettings } from '../lib/settings'
import { WEEKLY_PRESETS, useWeekly } from '../lib/xp'
import { GOAL_MAX, GOAL_MIN, GOAL_STEP, dateKey, formatXp, parseCustomGoal, presetFor } from './progressModel'
import { tr } from '../lib/i18n'
import './xp.css'
import './progress.css'

/** Goal chooser: the three presets, a custom amount, and "Turn off". */
export function GoalPicker({ goal, suggestion, weekKey, offer }: { goal: number | null; suggestion: number | null; weekKey: string; offer: boolean }) {
  const [custom, setCustom] = useState(false)
  const [text, setText] = useState(goal ? String(goal) : '')
  const chosen = presetFor(goal, WEEKLY_PRESETS)
  const parsed = parseCustomGoal(text)
  const suggestedPreset = suggestion === null ? null : presetFor(suggestion, WEEKLY_PRESETS)
  const showCustomOn = custom || (goal !== null && chosen === null)
  return (
    <div className="pv-goal-picker">
      <div className="pv-presets" role="group" aria-label={tr('Weekly goal', '每週目標')}>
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
              {on && <span className="pv-tag">{tr('Chosen', '已選')}</span>}
              {sug && <span className="pv-tag">{tr('Suggested', '建議')}</span>}
            </button>
          )
        })}
        <button type="button" className={`pv-preset${showCustomOn ? ' on' : ''}`} aria-pressed={showCustomOn} data-preset="custom" onClick={() => setCustom(true)}>
          <span className="pv-preset-name">{tr('Custom', '自訂')}</span>
          <span className="pv-preset-xp">{chosen === null && goal !== null ? formatXp(goal) : '…'}</span>
        </button>
      </div>
      {suggestion !== null && suggestedPreset === null && goal === null && (
        <p className="note small">{tr(`Based on your recent weeks, about ${formatXp(suggestion)} XP would suit you.`, `根據你最近幾週，大約 ${formatXp(suggestion)} XP 很適合你。`)} <button type="button" className="pv-link" onClick={() => setWeeklyGoal(suggestion)}>{tr(`Use ${formatXp(suggestion)}`, `使用 ${formatXp(suggestion)}`)}</button></p>
      )}
      {showCustomOn && (
        <form className="pv-custom" noValidate onSubmit={(e) => { e.preventDefault(); if (parsed !== null) setWeeklyGoal(parsed) }}>
          <label>
            {tr(`Weekly XP (${formatXp(GOAL_MIN)} to ${formatXp(GOAL_MAX)})`, `每週 XP（${formatXp(GOAL_MIN)} 到 ${formatXp(GOAL_MAX)}）`)}
            <input type="number" inputMode="numeric" min={GOAL_MIN} max={GOAL_MAX} step={GOAL_STEP} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <button type="submit" className="secondary" disabled={parsed === null}>{tr('Set goal', '設定目標')}</button>
          {parsed !== null && String(parsed) !== text.trim() && <span className="note small">{tr(`Will be set to ${formatXp(parsed)} XP`, `會設定為 ${formatXp(parsed)} XP`)}</span>}
        </form>
      )}
      <div className="pv-goal-actions">
        {goal !== null && <button type="button" className="pv-link" onClick={() => { setCustom(false); setText(''); setWeeklyGoal(null) }}>{tr('Turn off', '關閉')}</button>}
        {goal === null && offer && <button type="button" className="pv-link" onClick={() => updateSettings({ weeklyPromptDismissed: weekKey })}>{tr('Not now', '先不要')}</button>}
      </div>
    </div>
  )
}

/**
 * The weekly XP goal control, as it sits on the Settings "Daily goal and reminders" page (it used to be on the Progress screen).
 * Shows a note instead when XP or the weekly goal is hidden (Display page).
 */
export function WeeklyGoalSettings() {
  const { showXp, showWeekly } = useSettings()
  const weekly = useWeekly()
  const thisWeek = weekly?.totals.find((w) => w.isCurrent)
  const weekKey = thisWeek ? dateKey(thisWeek.start) : ''
  const goal = weekly?.goal ?? null
  return (
    <div id="settings-weekly-goal" tabIndex={-1}>
      {!showXp || !showWeekly ? (
        <p className="note small">{tr('The weekly XP goal is hidden. Turn on “Show XP and levels” and “Show weekly goal” on the Display page to use it.', '每週 XP 目標已隱藏。在「顯示」頁打開「顯示 XP 和等級」和「顯示每週目標」就能使用。')}</p>
      ) : !weekly ? (
        <p className="note small">{tr('Loading…', '載入中…')}</p>
      ) : (
        <>
          <p className="note small">
            {goal === null
              ? tr('Pick an amount of XP to aim for each week. It is only a guide, and you can change or turn it off any time.', '選一個每週想達到的 XP。這只是參考，隨時都可以更改或關閉。')
              : tr(`This week ${formatXp(thisWeek?.xp ?? 0)} / ${formatXp(goal)} XP.`, `本週 ${formatXp(thisWeek?.xp ?? 0)} / ${formatXp(goal)} XP。`)}
          </p>
          <GoalPicker goal={goal} suggestion={weekly.suggestion} weekKey={weekKey} offer={goal === null} />
        </>
      )}
    </div>
  )
}
