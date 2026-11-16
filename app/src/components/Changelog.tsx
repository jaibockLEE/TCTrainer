import { useState } from 'react'
import { CHANGELOG_VISIBLE, changelog, entryText, formatChangelogDate, type ChangelogEntry } from '../lib/changelog'
import { tr } from '../lib/i18n'

/** "What's new": a closed-by-default list of dated entries (Settings -> Help and about -> About). The latest title shows while closed. */
export function Changelog({ entries = changelog }: { entries?: ChangelogEntry[] }) {
  const [all, setAll] = useState(false)
  if (entries.length === 0) return null
  const shown = all ? entries : entries.slice(0, CHANGELOG_VISIBLE)
  const latest = entries[0]
  return (
    <details className="changelog">
      <summary>
        <span className="changelog-label">{tr("What's new", '最新消息')}</span>
        <span className="changelog-latest">{formatChangelogDate(latest.date)}{tr(': ', '：')}{entryText(latest).title}</span>
      </summary>
      <ol className="changelog-list">
        {shown.map((e, i) => {
          const t = entryText(e)
          return (
            <li key={`${e.date}-${i}`} className="changelog-entry">
              <h4 className="changelog-h"><time dateTime={e.date}>{formatChangelogDate(e.date)}</time> <span>{t.title}</span></h4>
              <ul>{t.items.map((x, j) => <li key={j}>{x}</li>)}</ul>
            </li>
          )
        })}
      </ol>
      {!all && entries.length > CHANGELOG_VISIBLE && (
        <button type="button" className="secondary small-btn changelog-older" onClick={() => setAll(true)}>{tr('Show older', '顯示較早的')}</button>
      )}
    </details>
  )
}
