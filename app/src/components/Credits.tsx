import { CREDITS } from '../lib/credits'

/** "Credits and licences": a closed-by-default list (Settings -> Help and about -> About), styled like What's new. */
export function Credits() {
  return (
    <details className="changelog credits">
      <summary>
        <span className="changelog-label">Credits and licences</span>
        <span className="changelog-latest">Dictionary, text reading, stroke data and translation</span>
      </summary>
      <ul className="credits-list">
        {CREDITS.map((c) => (
          <li key={c.use} className="credit">
            <h4 className="changelog-h">{c.use}</h4>
            <p>
              {c.source.map((s, i) => (
                <span key={s.href}>{i > 0 ? ' and ' : ''}<a href={s.href} target="_blank" rel="noreferrer">{s.name}</a></span>
              ))}
              {'. Licence: '}
              <a href={c.licence.href} target="_blank" rel="noreferrer">{c.licence.name}</a>.
            </p>
            {c.note && <p className="note small">{c.note}</p>}
          </li>
        ))}
      </ul>
    </details>
  )
}
