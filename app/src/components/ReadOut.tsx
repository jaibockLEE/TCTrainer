import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { playWord, speakText } from '../lib/audio'
import { placeLabel } from '../lib/dictionary'
import { READ_OUT } from '../lib/labels'
import { SYSTEM } from '../lib/l10n/system'
import { hasHanzi, segment, type Lexicon, type Token } from '../lib/ocr/words'
import { translate } from '../lib/translate'
import { Reading } from './Reading'
import './tools.css'

// Kept while the app is open, shared by the Camera and Handwriting tools: the switches start off (hanzi only) each launch.
let shown = { pinyin: false, english: false }

type Failure = keyof typeof READ_OUT.failed
type Translation = { kind: 'idle' | 'loading' } | { kind: 'done'; english: string } | { kind: 'error'; reason: Failure }

/**
 * Chinese text read out word by word (the Camera and Handwriting tools): each line split into dictionary words, hanzi only at
 * first. The Pinyin switch shows pinyin under every word; the English switch shows a machine translation of the whole text
 * (sent to /api/translate, only when switched on). `compact` hides the "Show" label visually (Handwriting's small text box). Tapping a word opens its readings, meanings and where the books teach it.
 */
export function ReadOut({ text, lex, full, tag, compact = false }: { text: string; lex: Lexicon; full: boolean; tag: string; compact?: boolean }) {
  const ids = useId()
  const detailRef = useRef<HTMLHeadingElement>(null)
  const [show, setShow] = useState(shown)
  const [picked, setPicked] = useState<{ line: number; index: number } | null>(null)
  const [tr, setTr] = useState<Translation>({ kind: 'idle' })

  useEffect(() => { shown = show }, [show])
  useEffect(() => { setPicked(null) }, [text])
  useEffect(() => { if (picked) detailRef.current?.focus({ preventScroll: false }) }, [picked])

  const lines = useMemo(() => text.split('\n').filter((l) => l.trim()).map((l) => segment(l, lex)), [text, lex])
  const chinese = hasHanzi(text)

  // The whole text's translation, asked for only while English is on (a short pause first, so typing does not send each letter).
  useEffect(() => {
    if (!show.english || !chinese) { setTr({ kind: 'idle' }); return }
    const ctl = new AbortController()
    setTr({ kind: 'loading' })
    const timer = setTimeout(() => {
      translate(text, ctl.signal).then((r) => {
        if (!ctl.signal.aborted) setTr(r.ok ? { kind: 'done', english: r.english } : { kind: 'error', reason: r.reason })
      }, () => {})
    }, 400)
    return () => { clearTimeout(timer); ctl.abort() }
  }, [text, show.english, chinese])

  const pickedToken: Token | undefined = picked ? lines[picked.line]?.filter((t) => t.hanzi)[picked.index] : undefined

  return (
    <div className="read-out" data-readout={tag}>
      {!full && <p className="note">{READ_OUT.bookOnly}</p>}
      <fieldset className="cam-switches">
        <legend className={compact ? 'sr-only' : 'dict-label'}>{READ_OUT.showLegend}</legend>
        <label className="cam-switch"><input type="checkbox" role="switch" checked={show.pinyin} onChange={(e) => setShow((s) => ({ ...s, pinyin: e.target.checked }))} /> {READ_OUT.pinyin}</label>
        <label className="cam-switch"><input type="checkbox" role="switch" checked={show.english} onChange={(e) => setShow((s) => ({ ...s, english: e.target.checked }))} /> {READ_OUT.english}</label>
      </fieldset>

      <div className="cam-lines" lang="zh-TW">
        {lines.map((tokens, li) => {
          let hi = -1
          return (
            <p className="cam-line" key={li}>
              {tokens.map((t, ti) => {
                if (!t.hanzi) return <span className="cam-other" key={ti}>{t.text}</span>
                const index = ++hi
                const s = t.senses?.[0]
                const on = picked?.line === li && picked.index === index
                return (
                  <button
                    type="button" key={ti} className={`cam-word${s ? '' : ' unknown'}${s?.word ? ' book' : ''}${on ? ' on' : ''}`}
                    aria-expanded={on} data-word={t.text}
                    onClick={() => setPicked(on ? null : { line: li, index })}
                  >
                    <span className="cam-hanzi">{t.text}</span>
                    {show.pinyin && <span className="cam-py" lang="zh-Latn-pinyin">{s ? <Reading pinyin={s.pinyin} /> : '?'}</span>}
                  </button>
                )
              })}
            </p>
          )
        })}
      </div>

      {show.english && chinese && (
        <div className="cam-translation" aria-live="polite" data-translation={tr.kind}>
          <span className="dict-label">{READ_OUT.translationLabel}</span>
          {tr.kind === 'loading' && <p className="note">{READ_OUT.translating}</p>}
          {tr.kind === 'done' && (
            <>
              <p className="cam-translation-text" lang="en">{tr.english}</p>
              <p className="note cam-machine">{READ_OUT.machine}</p>
            </>
          )}
          {tr.kind === 'error' && <p className="cam-error">{READ_OUT.failed[tr.reason]}</p>}
        </div>
      )}
      <p className="note">{READ_OUT.tapHint}</p>

      {pickedToken && (
        <div className="cam-detail" aria-labelledby={`${ids}-d`}>
          <div className="cam-detail-head">
            <h3 id={`${ids}-d`} tabIndex={-1} ref={detailRef} lang="zh-TW">{pickedToken.text}</h3>
            <button type="button" className="play small" aria-label={SYSTEM.play(pickedToken.text)} onClick={() => { const w = pickedToken.senses?.[0]?.word; if (w) void playWord(w); else speakText(pickedToken.text) }}>▶</button>
          </div>
          {pickedToken.senses?.length ? (
            <ul className="cam-senses">
              {pickedToken.senses.slice(0, 6).map((s, i) => (
                <li key={i}>
                  <Reading pinyin={s.pinyin} />
                  <span className="cam-sense-en" lang="en">{s.english}</span>
                  {s.word && <span className="cam-book">{READ_OUT.inBooks(placeLabel({ book: s.word.book, lesson: s.word.lesson }))}</span>}
                </li>
              ))}
            </ul>
          ) : <p className="note">{READ_OUT.unknown}</p>}
          <button type="button" className="secondary" onClick={() => setPicked(null)}>{READ_OUT.closeWord}</button>
        </div>
      )}
    </div>
  )
}
