import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { playWord } from '../lib/audio'
import { allEntries, booksOf, FIELDS, lessonsOf, placeLabel, searchEntries, SORTS, type SearchField, type SortKey } from '../lib/dictionary'
import { TOOLS } from '../lib/labels'
import { Reading } from './Reading'
import './tools.css'

/** How many rows render at first and per "Show more" tap (the whole series is ~1,600 words). */
export const PAGE = 50

interface State { text: string; field: SearchField; books: number[]; lesson: number | null; sort: SortKey }
const START: State = { text: '', field: 'all', books: [], lesson: null, sort: 'book' }
// Kept for this visit of the app: leaving the Tools tab and coming back keeps the search.
let remembered: State = START

/**
 * The Dictionary tool: every word in the book series, with a search box (hanzi, pinyin with or without tones, English), book
 * chips (several can be chosen), a lesson picker when one book is chosen, and a sort. Search and sort are lib/dictionary.ts.
 */
export function Dictionary({ onBack }: { onBack: () => void }) {
  const entries = allEntries()
  const books = useMemo(() => booksOf(entries), [entries])
  const [s, setS] = useState<State>(remembered)
  const [shown, setShown] = useState(PAGE)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const ids = useId()
  const update = (patch: Partial<State>) => setS((prev) => {
    const next = { ...prev, ...patch }
    if (next.books.length !== 1) next.lesson = null
    return next
  })
  useEffect(() => { remembered = s; setShown(PAGE) }, [s])
  useEffect(() => { headingRef.current?.focus({ preventScroll: true }) }, [])

  const results = useMemo(() => searchEntries(entries, s), [entries, s])
  const lessons = s.books.length === 1 ? lessonsOf(entries, s.books[0]) : []
  const toggleBook = (b: number) => update({ books: s.books.includes(b) ? s.books.filter((x) => x !== b) : [...s.books, b].sort((x, y) => x - y) })
  const filtered = s.text.trim() !== '' || s.books.length > 0
  const count = results.length === 1 ? '1 word' : `${results.length.toLocaleString('en')} words`

  return (
    <section className="dictionary panel" aria-labelledby={`${ids}-h`}>
      <button type="button" className="secondary tools-back" onClick={onBack}>‹ {TOOLS.back}</button>
      <h2 id={`${ids}-h`} tabIndex={-1} ref={headingRef}>{TOOLS.dictionary}</h2>
      <p className="note">{TOOLS.dictionaryLead}</p>

      <form className="dict-controls" role="search" onSubmit={(e) => { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur() }}>
        <label className="dict-label" htmlFor={`${ids}-q`}>{TOOLS.search}</label>
        <div className="dict-search-row">
          <input
            id={`${ids}-q`} className="dict-search" type="search" value={s.text} autoComplete="off" autoCapitalize="off" spellCheck={false}
            enterKeyHint="search" placeholder={TOOLS.searchHint} aria-describedby={`${ids}-count`}
            onChange={(e) => update({ text: e.target.value })}
          />
        </div>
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
              <button key={b} type="button" className={`dict-chip${s.books.includes(b) ? ' on' : ''}`} aria-pressed={s.books.includes(b)} onClick={() => toggleBook(b)}>Book {b}</button>
            ))}
          </div>
        </fieldset>
        <div className="dict-selects">
          {lessons.length > 0 && (
            <div className="dict-select">
              <label className="dict-label" htmlFor={`${ids}-lesson`}>{TOOLS.lesson}</label>
              <select id={`${ids}-lesson`} value={s.lesson ?? ''} onChange={(e) => update({ lesson: e.target.value ? Number(e.target.value) : null })}>
                <option value="">{TOOLS.allLessons}</option>
                {lessons.map((l) => <option key={l} value={l}>Lesson {l}</option>)}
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
      </form>

      <p className="dict-count" id={`${ids}-count`} role="status" aria-live="polite">
        {count}{s.text.trim() && results.length > 1 ? `. ${TOOLS.closestFirst}` : ''}
      </p>
      {filtered && <button type="button" className="secondary dict-clear" onClick={() => setS({ ...START, sort: s.sort, field: s.field })}>{TOOLS.clear}</button>}

      {results.length === 0 ? (
        <p className="dict-empty">{TOOLS.noMatch}</p>
      ) : (
        <ul className="word-list dict-list">
          {results.slice(0, shown).map((e) => (
            <li key={e.id} data-word={e.id}>
              <button type="button" className="play small" onClick={() => playWord(e.id)} aria-label={`Play ${e.hanzi}`}>▶</button>
              <div className="word-main">
                <span className="hanzi-sm" lang="zh-TW">{e.hanzi}</span>
                <Reading pinyin={e.pinyin} />
              </div>
              <div className="word-english">{e.english}</div>
              <div className="dict-places">
                {placeLabel(e.places[0])}
                {e.places.length > 1 && <span className="dict-also">{`. Also in ${e.places.slice(1).map((p) => `book ${p.book}, lesson ${p.lesson}`).join('; ')}`}</span>}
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
    </section>
  )
}
