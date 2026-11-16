import { tr } from '../lib/i18n'
import type { Badge } from '../lib/mastery'
import { MAX_LEVEL, formatPct, levelLabel, levelName, masterySpoken, masteryText } from './masteryView'
import './mastery.css'

const R = 15
const CIRC = 2 * Math.PI * R

function CheckIcon() {
  return (
    <svg className="mb-icon" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="7" fill="currentColor" />
      <path d="M4.6 8.3l2.3 2.3 4.5-4.9" fill="none" stroke="var(--surface)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/**
 * Lesson mastery. `card`: a ring with the percent, the text "Mastery 62%" and, once earned, a "Mastered" badge (text + icon).
 * `mini`: just the percent, for dense rows. Informational only: it only ever goes up.
 */
export function MasteryBadge({ pct, badge = null, variant = 'card' }: { pct: number; badge?: Badge; variant?: 'card' | 'mini' }) {
  const mastered = badge === 'mastered'
  if (variant === 'mini') {
    return (
      <span className={`mastery-mini${mastered ? ' is-mastered' : ''}`} role="img" aria-label={masterySpoken(pct, badge)} data-mastery-mini>
        {mastered && <CheckIcon />}
        {formatPct(pct)}
      </span>
    )
  }
  const frac = Math.max(0, Math.min(1, pct / 100))
  return (
    <div className={`mastery-badge${mastered ? ' is-mastered' : ''}`} role="img" aria-label={masterySpoken(pct, badge)} data-mastery-badge>
      <svg className="mb-ring" viewBox="0 0 36 36" width="40" height="40" aria-hidden="true" focusable="false">
        <circle className="mb-track" cx="18" cy="18" r={R} />
        <circle className="mb-fill" cx="18" cy="18" r={R} strokeDasharray={`${(CIRC * frac).toFixed(2)} ${CIRC.toFixed(2)}`} transform="rotate(-90 18 18)" />
      </svg>
      <span className="mb-text" aria-hidden="true">
        <strong>{masteryText(pct)}</strong>
        <small className="mb-plain">{tr('How well you know this lesson', '你對這一課的熟悉程度')}</small>
        {mastered && <span className="mb-mastered"><CheckIcon /> {tr('Mastered', '已熟練')}</span>}
      </span>
    </div>
  )
}

/** Five pips for levels 1-5 (filled up to the level); level 0 is all hollow. The name is spoken, and shown when `showName`. */
export function LevelPips({ level, showName = false }: { level: number; showName?: boolean }) {
  const l = Math.max(0, Math.min(MAX_LEVEL, level))
  return (
    <span className="level-pips" role="img" aria-label={levelLabel(l)} title={levelLabel(l)} data-level={l}>
      <span className="lp-dots" aria-hidden="true">
        {Array.from({ length: MAX_LEVEL }, (_, i) => <i key={i} className={`lp-dot l${i + 1}${i < l ? ' on' : ''}`} />)}
      </span>
      {showName && <span className="lp-name" aria-hidden="true">{levelName(l)}</span>}
    </span>
  )
}

/** Neutral chip for a word whose memory is due a top-up. */
export function RefreshChip() {
  return <span className="refresh-chip" data-refresh>{tr('Ready for a refresh', '可以複習一下了')}</span>
}
