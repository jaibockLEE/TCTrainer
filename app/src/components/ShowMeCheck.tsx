import { useId } from 'react'
import type { BoardMe } from '../lib/leaderboard'
import { SHOW_ME_HELP, showMeLabel } from './leaderboardModel'
import './leaderboard.css'

/**
 * The choice offered before a join is confirmed: ticked by default ("show me on this group's board"), easy to untick.
 * Unticked, the learner joins hidden. Used by the invite card and the Join with a code form.
 */
export function ShowMeCheck({ me, checked, onChange, disabled }: { me: BoardMe | null; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const help = useId()
  return (
    <div className="lb-showme">
      <label className="lb-check">
        <input type="checkbox" checked={checked} disabled={disabled} aria-describedby={help} onChange={(e) => onChange(e.target.checked)} />
        <span>{showMeLabel(me?.profile.nickname ?? '', me?.profile.avatar ?? '')}</span>
      </label>
      <p id={help} className="note small">{SHOW_ME_HELP}</p>
    </div>
  )
}
