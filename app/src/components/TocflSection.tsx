import { isZh, tr } from '../lib/i18n'
import { levelHistogram, useMastery } from '../lib/mastery'
import { TOCFL_LEVELS, tocflCounts, tocflProgress, type TocflBand, type TocflLevel } from '../lib/tocfl'
import './progress.css'
import './mastery.css'
import './tocfl.css'

const num = (n: number): string => n.toLocaleString('en-US')
const levelName = (l: TocflLevel): string => (isZh ? l.zh : l.en)
const BANDS: { band: TocflBand; name: string }[] = [
  { band: 'novice', name: tr('Novice', '準備級') },
  { band: 'A', name: tr('Band A', '入門基礎級（A）') },
  { band: 'B', name: tr('Band B', '進階高階級（B）') },
  { band: 'C', name: tr('Band C', '流利精通級（C）') },
]
const words = (n: number): string => tr(`${num(n)} ${n === 1 ? 'word' : 'words'}`, `${num(n)} 個單字`)

/** Progress: how many words you can recall, against the cumulative totals of the TOCFL word lists (by count only). */
export function TocflSection() {
  const map = useMastery()
  const c = tocflCounts(levelHistogram(map))
  const p = tocflProgress(c.recalled, c.strong)
  const reached = p.reached >= 0 ? TOCFL_LEVELS[p.reached] : null
  const next = p.next >= 0 ? TOCFL_LEVELS[p.next] : null

  const known = tr(`${words(p.total)} known`, `已掌握 ${words(p.total)}`)
  const reachedText = reached ? tr(`${reached.en} reached`, `已達${reached.zh}`) : null
  const nextText = next
    ? tr(`Next: ${next.en} at ${num(next.words)} words (${num(p.toGo)} to go)`, `下一級：${next.zh}，${num(next.words)} 個單字（還差 ${num(p.toGo)} 個）`)
    : tr('Every listed level reached by word count.', '依單字數，所有列出的等級都已達到。')
  const spoken = tr(
    `${words(p.total)} known, ${num(p.strong)} of them written or mastered.${reached ? ` ${reached.en} reached.` : ''} ${next ? `Next level: ${next.en} at ${num(next.words)} words, ${num(p.toGo)} to go.` : 'Every listed level reached.'} Counts words at Recalled or higher.`,
    `已掌握 ${words(p.total)}，其中 ${num(p.strong)} 個會寫或已熟練。${reached ? `已達${reached.zh}。` : ''}${next ? `下一級：${next.zh}，${num(next.words)} 個單字，還差 ${num(p.toGo)} 個。` : '所有列出的等級都已達到。'}計算「記得」以上的單字。`,
  )

  return (
    <section className="panel pv-panel" aria-labelledby="pv-tocfl" data-section="tocfl">
      <h2 id="pv-tocfl" className="pv-h">{tr('TOCFL levels', 'TOCFL 等級')}</h2>
      <p className="tocfl-line" data-testid="tocfl-line"><strong>{known}</strong>{reachedText && <> · {reachedText}</>}</p>
      <p className="tocfl-next" data-testid="tocfl-next">{nextText}</p>
      <div
        className="tocfl-bar" role="progressbar" aria-label={spoken}
        aria-valuemin={p.min} aria-valuemax={p.max} aria-valuenow={p.value}
        aria-valuetext={tr(`${num(p.value)} of ${num(p.max)} words`, `${num(p.value)} / ${num(p.max)} 個單字`)}
      >
        {p.strongFrac > 0 && <i className="tocfl-seg strong" data-seg="strong" style={{ width: `${p.strongFrac * 100}%` }} />}
        {p.recalledFrac > 0 && <i className="tocfl-seg recalled" data-seg="recalled" style={{ width: `${p.recalledFrac * 100}%` }} />}
      </div>
      <div className="tocfl-ends" aria-hidden="true"><span>{num(p.min)}</span><span>{num(p.max)}</span></div>
      <ul className="tocfl-key">
        <li data-key="strong"><i className="strong" aria-hidden="true" />{tr(`Written or mastered: ${num(p.strong)}`, `會寫或熟練：${num(p.strong)}`)}</li>
        <li data-key="recalled"><i className="recalled" aria-hidden="true" />{tr(`Recalled: ${num(p.recalled)}`, `記得：${num(p.recalled)}`)}</li>
      </ul>

      <div className="tocfl-ladder" data-testid="tocfl-ladder">
        {BANDS.map(({ band, name }) => (
          <div key={band} className="tocfl-band">
            <p className="tocfl-band-name" id={`tocfl-band-${band}`}>{name}</p>
            <ul aria-labelledby={`tocfl-band-${band}`}>
              {TOCFL_LEVELS.map((l, i) => l.band !== band ? null : (
                <li
                  key={l.id} className={`tocfl-row${i <= p.reached ? ' reached' : ''}${i === p.next ? ' current' : ''}`}
                  data-level={l.id} data-reached={i <= p.reached ? '' : undefined} data-current={i === p.next ? '' : undefined}
                >
                  <span className="tocfl-mark" aria-hidden="true">{i <= p.reached ? '✓' : ''}</span>
                  <span className="tocfl-name">{levelName(l)}</span>
                  <span className="tocfl-cefr">{l.cefr ?? ''}</span>
                  <span className="tocfl-words">{words(l.words)}</span>
                  {i <= p.reached && <span className="pv-sr">{tr(', reached', '，已達到')}</span>}
                  {i === p.next && <span className="pv-sr">{tr(', next', '，下一級')}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="note small tocfl-note">{tr('Based on how many words you know, not the official TOCFL word list.', '依你會的單字數計算，不是對照 TOCFL 官方詞表。')}</p>
    </section>
  )
}
