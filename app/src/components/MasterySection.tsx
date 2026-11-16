import { tr } from '../lib/i18n'
import { STUDY } from '../lib/l10n/study'
import { levelHistogram, useMastery } from '../lib/mastery'
import { BOOKS } from '../lib/vocab'
import { LEVEL_NAMES, bookRows, bookRowSummary, countsSummary, formatPct, histogramModel, segmentWidths } from './masteryView'
import './progress.css'
import './mastery.css'

/** Progress: mastery per book (stacked level bars) and a words-by-level histogram. Learning evidence, not points. */
export function MasterySection() {
  const map = useMastery()
  const rows = bookRows(BOOKS, map, (b) => levelHistogram(map, b))
  const all = levelHistogram(map)
  const m = histogramModel(all)
  const b = m.box

  return (
    <section className="panel pv-panel" aria-labelledby="pv-mastery" data-section="mastery">
      <h2 id="pv-mastery" className="pv-h">{tr('Mastery', '熟練度')}</h2>
      <p className="note small mastery-explain">
        {tr(`Each word climbs six levels as you practice it on different days: New, Seen, Recognised, Recalled, Written, Mastered. Levels never go down, so these numbers only ever grow.`, `每個單字在不同的日子練習後，會往上升六個等級：${LEVEL_NAMES.join('、')}。等級不會下降，所以這些數字只會增加。`)}
      </p>

      <ul className="mastery-books" aria-label={tr('Mastery by book', '各冊熟練度')}>
        {rows.map((r) => (
          <li key={r.book} className="mastery-book" data-book={r.book}>
            <div className="mastery-book-head">
              <strong>{STUDY.book(r.book)}</strong>
              <span>{formatPct(r.pct)} · {tr(`${r.total} words`, `${r.total} 個單字`)}</span>
            </div>
            <div className="mastery-stack" role="img" aria-label={bookRowSummary(r)}>
              {segmentWidths(r.counts).map((w, i) => w > 0 && <i key={i} className={`s${i}`} style={{ width: `${w}%` }} />)}
            </div>
          </li>
        ))}
      </ul>
      <ul className="mastery-key" aria-hidden="true">
        {LEVEL_NAMES.map((n, i) => <li key={n}><i className={`s${i}`} />{i} {n}</li>)}
      </ul>

      <figure className="pv-figure">
        <svg viewBox={`0 0 ${b.width} ${b.height}`} className="pv-svg" role="img" aria-label={m.summary} data-chart="mastery">
          {m.ticks.map((t) => (
            <g key={t.value}>
              <line className="pv-grid" x1={b.left} x2={b.width - b.right} y1={t.y} y2={t.y} />
              <text className="pv-tick" x={b.left - 6} y={t.y} textAnchor="end" dominantBaseline="middle">{t.label}</text>
            </g>
          ))}
          {m.bars.map((bar) => (
            <g key={bar.level}>
              <rect className={`pv-hbar s${bar.level}`} x={bar.x} y={bar.y} width={bar.width} height={bar.height} rx={3} data-level={bar.level} />
              {bar.count > 0 && <text className="pv-value" x={bar.cx} y={bar.y - 4} textAnchor="middle">{bar.count}</text>}
              <text className="pv-tick now" x={bar.cx} y={b.height - b.bottom + 13} textAnchor="middle">{bar.level}</text>
              <text className="pv-tick" x={bar.cx} y={b.height - b.bottom + 25} textAnchor="middle" style={{ fontSize: 9 }}>{bar.name}</text>
            </g>
          ))}
        </svg>
        <figcaption className="pv-legend"><span>{tr('Words at each level, all books', '各級的單字（所有課本）')}</span></figcaption>
      </figure>

      <div className="pv-sr">
        <table data-table="mastery-levels">
          <caption>{m.summary}</caption>
          <thead><tr><th scope="col">{tr('Level', '等級')}</th><th scope="col">{tr('Name', '名稱')}</th><th scope="col">{tr('Words', '單字')}</th></tr></thead>
          <tbody>
            {LEVEL_NAMES.map((n, i) => <tr key={n}><th scope="row">{i}</th><td>{n}</td><td>{all[i]}</td></tr>)}
          </tbody>
        </table>
        <table data-table="mastery-books">
          <caption>{tr(`Mastery by book. ${countsSummary(all)} overall.`, `各冊熟練度。全部：${countsSummary(all)}。`)}</caption>
          <thead><tr><th scope="col">{tr('Book', '課本')}</th><th scope="col">{tr('Mastery', '熟練度')}</th>{LEVEL_NAMES.map((n) => <th key={n} scope="col">{n}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.book}><th scope="row">{STUDY.book(r.book)}</th><td>{formatPct(r.pct)}</td>{r.counts.map((c, i) => <td key={i}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
