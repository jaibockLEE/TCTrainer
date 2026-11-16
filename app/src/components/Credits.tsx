import { CREDITS } from '../lib/credits'
import { tr } from '../lib/i18n'

/**
 * The Credits section on Settings -> Help and about: every attribution in one place (data, libraries, voices, translation),
 * closed by default. Links are full-size tap targets.
 */
export function Credits() {
  return (
    <details className="changelog credits">
      <summary>
        <span className="changelog-label">{tr('Credits and licences', '致謝與授權')}</span>
        <span className="changelog-latest">{tr('Dictionary, text reading, stroke data, voices, translation and libraries', '字典、文字辨識、筆畫資料、語音、翻譯和程式庫')}</span>
      </summary>
      <ul className="credits-list">
        {CREDITS.map((c) => (
          <li key={c.use} className="credit">
            <h4 className="changelog-h">{c.use}</h4>
            <div className="credit-links">
              {c.source.map((s) => <a key={s.href} className="credit-link" href={s.href} target="_blank" rel="noreferrer">{s.name}</a>)}
              {c.licence && <a className="credit-link licence" href={c.licence.href} target="_blank" rel="noreferrer">{tr('Licence: ', '授權：')}{c.licence.name}</a>}
            </div>
            {c.note && <p className="note small">{c.note}</p>}
          </li>
        ))}
      </ul>
    </details>
  )
}
