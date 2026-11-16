import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { playWord } from '../lib/audio'
import { allEntries, booksOf, FIELDS, lessonsOf, placeLabel, searchEntries, SORTS, type SearchField, type SortKey } from '../lib/dictionary'
import { isZh, tr } from '../lib/i18n'
import { SYSTEM } from '../lib/l10n/system'
import { TOOLS } from '../lib/labels'
import { Reading } from './Reading'
import { ToolHead } from './ToolHead'
import './tools.css'

/** How many rows render at first and per "Show more" tap (the whole series is ~1,600 words). */
export const PAGE = 50

interface State { text: string; field: SearchField; books: number[]; lesson: number | null; sort: SortKey }
const START: State = { text: '', field: 'all', books: [], lesson: null, sort: 'book' }
// Kept for this visit of the app: leaving the Tools tab and coming back keeps the search.
let remembered: State = START

/** How many filters differ from the defaults (shown on the Filters button). Sorting is not a filter. */
export const activeFilters = (s: Pick<State, 'field' | 'books' | 'lesson'>) => (s.field !== 'all' ? 1 : 0) + (s.books.length ? 1 : 0) + (s.lesson !== null ? 1 : 0)

/** A funnel, the usual "filters" sign. */
const FunnelIcon = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
    <path d="M3 5h18l-7 8.5V19l-4 2v-7.5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
  </svg>
)

/**
 * The Dictionary tool: every word in the book series. One screen: the search box with a Filters button, then the results,
 * which scroll on their own. The filters (search in, books, lesson) and the sort are in a side panel that slides in from the
 * right when the Filters button is tapped. Search and sort are lib/dictionary.ts.
 */
export function Dictionary({ onBack }: { onBack: () => void }) {
  const entries = allEntries()
  const books = useMemo(() => booksOf(entries), [entries])
  const [s, setS] = useState<State>(remembered)
  const [shown, setShown] = useState(PAGE)
  const [open, setOpen] = useState(false)
  const filterBtn = useRef<HTMLButtonElement>(null)
  const drawerHead = useRef<HTMLHeadingElement>(null)
  const drawer = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(false)
  const ids = useId()
  const update = (patch: Partial<State>) => setS((prev) => {
    const next = { ...prev, ...patch }
    if (next.books.length !== 1) next.lesson = null
    return next
  })
  useEffect(() => { remembered = s; setShown(PAGE); listRef.current?.scrollTo?.({ top: 0 }) }, [s])
  // Opening moves focus into the panel; closing returns it to the Filters button.
  useEffect(() => {
    if (open) drawerHead.current?.focus()
    else if (wasOpen.current) filterBtn.current?.focus()
    wasOpen.current = open
  }, [open])

  const results = useMemo(() => searchEntries(entries, s), [entries, s])
  const lessons = s.books.length === 1 ? lessonsOf(entries, s.books[0]) : []
  const toggleBook = (b: number) => update({ books: s.books.includes(b) ? s.books.filter((x) => x !== b) : [...s.books, b].sort((x, y) => x - y) })
  const filtered = s.text.trim() !== '' || activeFilters(s) > 0
  const count = isZh ? `${results.length.toLocaleString('zh-TW')} 個字` : results.length === 1 ? '1 word' : `${results.length.toLocaleString('en')} words`
  const nOn = activeFilters(s)

  // The panel is modal: Escape closes it and Tab stays inside it.
  const onDrawerKey = (e: ReactKeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); return }
    if (e.key !== 'Tab' || !drawer.current) return
    const els = [...drawer.current.querySelectorAll<HTMLElement>('button, input, select, [tabindex="-1"]')].filter((x) => !x.hasAttribute('disabled'))
    const focusable = els.filter((x) => x.tabIndex >= 0)
    if (!focusable.length) return
    const first = focusable[0], last = focusable[focusable.length - 1]
    if (e.shiftKey && (document.activeElement === first || document.activeElement === drawerHead.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
  }

  return (
    <section className="dictionary panel tool-page" aria-labelledby={`${ids}-h`}>
      <ToolHead id={`${ids}-h`} title={TOOLS.dictionary} onBack={onBack} />

      <form className="dict-controls" role="search" onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur() }}>
        <label className="sr-only" htmlFor={`${ids}-q`}>{TOOLS.search}</label>
        <div className="dict-search-row">
          <input
            id={`${ids}-q`} className="dict-search" type="search" value={s.text} autoComplete="off" autoCapitalize="off" spellCheck={false}
            enterKeyHint="search" placeholder={TOOLS.searchHint} aria-describedby={`${ids}-count`}
            onChange={(e) => update({ text: e.target.value })}
          />
          <button
            type="button" ref={filterBtn} className={`dict-filter-btn${nOn ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={open}
            aria-label={TOOLS.filtersLabel(nOn)} onClick={() => setOpen(true)}
          >
            <FunnelIcon />
            {nOn > 0 && <span className="dict-badge" aria-hidden="true">{nOn}</span>}
          </button>
        </div>
      </form>

      <div className="dict-count-row">
        <p className="dict-count" id={`${ids}-count`} role="status" aria-live="polite">
          {count}{s.text.trim() && results.length > 1 ? `${tr('. ', '。')}${TOOLS.closestFirst}` : ''}
        </p>
        {filtered && <button type="button" className="link-btn dict-clear" onClick={() => setS({ ...START, sort: s.sort })}>{TOOLS.clear}</button>}
      </div>

      <div className="tool-scroll dict-scroll" ref={listRef}>
        {results.length === 0 ? (
          <p className="dict-empty">{TOOLS.noMatch}</p>
        ) : (
          <ul className="word-list dict-list">
            {results.slice(0, shown).map((e) => (
              <li key={e.id} data-word={e.id}>
                <button type="button" className="play small" onClick={() => playWord(e.id)} aria-label={SYSTEM.play(e.hanzi)}>▶</button>
                <div className="word-main">
                  <span className="hanzi-sm" lang="zh-TW">{e.hanzi}</span>
                  <Reading pinyin={e.pinyin} />
                </div>
                <div className="word-english">{e.english}</div>
                <div className="dict-places">
                  {placeLabel(e.places[0])}
                  {e.places.length > 1 && <span className="dict-also">{tr(`. Also in ${e.places.slice(1).map((p) => `book ${p.book}, lesson ${p.lesson}`).join('; ')}`, `。也在${e.places.slice(1).map(placeLabel).join('、')}`)}</span>}
                </div>
              </li>
            ))}
          </ul>
        )}
        {shown < results.length && (
          <button type="button" className="secondary dict-more" onClick={() => setShown((n) => n + PAGE)}>
            {TOOLS.showMore(Math.min(PAGE, results.length - shown), results.length - shown)}
          </button>
        )}
      </div>

      {open && (
        <>
          <div className="dict-backdrop" onClick={() => setOpen(false)} aria-hidden="true" />
          <div className="dict-drawer" role="dialog" aria-modal="true" aria-labelledby={`${ids}-fh`} ref={drawer} onKeyDown={onDrawerKey}>
            <div className="dict-drawer-head">
              <h3 id={`${ids}-fh`} tabIndex={-1} ref={drawerHead}>{TOOLS.filters}</h3>
              <button type="button" className="secondary dict-done" onClick={() => setOpen(false)}>{TOOLS.done}</button>
            </div>
            <div className="dict-drawer-body">
              <fieldset className="dict-fieldset">
                <legend className="dict-label">{TOOLS.searchIn}</legend>
                <div className="dict-chips">
                  {FIELDS.map((f) => (
                    <label key={f.id} className={`dict-chip${s.field === f.id ? ' on' : ''}`}>
                      <input type="radio" name={`${ids}-field`} value={f.id} checked={s.field === f.id} onChange={() => update({ field: f.id })} />
                      {f.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="dict-fieldset">
                <legend className="dict-label">{TOOLS.books}</legend>
                <div className="dict-chips">
                  <button type="button" className={`dict-chip${s.books.length === 0 ? ' on' : ''}`} aria-pressed={s.books.length === 0} onClick={() => update({ books: [] })}>{TOOLS.allBooks}</button>
                  {books.map((b) => (
                    <button key={b} type="button" className={`dict-chip${s.books.includes(b) ? ' on' : ''}`} aria-pressed={s.books.includes(b)} onClick={() => toggleBook(b)}>{SYSTEM.book(b)}</button>
                  ))}
                </div>
              </fieldset>
              <div className="dict-selects">
                {lessons.length > 0 && (
                  <div className="dict-select">
                    <label className="dict-label" htmlFor={`${ids}-lesson`}>{TOOLS.lesson}</label>
                    <select id={`${ids}-lesson`} value={s.lesson ?? ''} onChange={(e) => update({ lesson: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">{TOOLS.allLessons}</option>
                      {lessons.map((l) => <option key={l} value={l}>{SYSTEM.lesson(l)}</option>)}
                    </select>
                  </div>
                )}
                <div className="dict-select">
                  <label className="dict-label" htmlFor={`${ids}-sort`}>{TOOLS.sort}</label>
                  <select id={`${ids}-sort`} value={s.sort} onChange={(e) => update({ sort: e.target.value as SortKey })}>
                    {SORTS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                  </select>
                </div>
              </div>
              <p className="dict-drawer-count" aria-hidden="true">{count}</p>
              {nOn > 0 && <button type="button" className="secondary dict-reset" onClick={() => update({ field: 'all', books: [], lesson: null })}>{TOOLS.clearFilters}</button>}
            </div>
          </div>
        </>
      )}
    </section>
  )
}
