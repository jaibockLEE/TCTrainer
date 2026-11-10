import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { playWord, speakText } from '../lib/audio'
import { CAMERA, TOOLS } from '../lib/labels'
import { CEDICT_CREDIT, loadLexicon } from '../lib/ocr/cedict'
import { closeReader, photoCanvas, pruneToolCache, readText, type ReadProgress } from '../lib/ocr/reader'
import { cleanOcrText, hanziCount, segment, type Lexicon, type Token } from '../lib/ocr/words'
import { placeLabel } from '../lib/dictionary'
import { Reading } from './Reading'
import './tools.css'

type Box = { x: number; y: number; w: number; h: number }
type Phase = { kind: 'start' } | { kind: 'reading'; progress: ReadProgress } | { kind: 'done' } | { kind: 'error'; message: string }

// Kept while the app is open: the reveal switches start off (hanzi only) each time the app starts.
let shown = { pinyin: false, english: false }

/** The first sense, short enough for a word card ("good; fine"). */
const short = (english: string) => {
  const first = english.split(/;\s*/).slice(0, 2).join('; ')
  return first.length > 40 ? `${first.slice(0, 38)}…` : first
}

/**
 * The Camera tool: take or choose a photo of printed Chinese; the phone reads the characters (lib/ocr/reader.ts) and splits
 * them into words (lib/ocr/words.ts) looked up in the book words and CC-CEDICT. Only the hanzi show at first; switches reveal
 * pinyin and English for every word, and tapping a word shows its readings and meanings. Dragging on the photo reads just
 * that part. The recognised text can be corrected by hand.
 */
export function CameraTool({ onBack }: { onBack: () => void }) {
  const ids = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const detailRef = useRef<HTMLHeadingElement>(null)
  const photoRef = useRef<HTMLDivElement>(null)
  const [photo, setPhoto] = useState<{ url: string; bitmap: ImageBitmap | HTMLImageElement } | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'start' })
  const [text, setText] = useState('')
  const [lex, setLex] = useState<{ lex: Lexicon; full: boolean } | null>(null)
  const [show, setShow] = useState(shown)
  const [picked, setPicked] = useState<{ line: number; index: number } | null>(null)
  const [box, setBox] = useState<Box | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const runId = useRef(0)

  useEffect(() => { headingRef.current?.focus({ preventScroll: true }); void pruneToolCache(); return () => closeReader() }, [])
  useEffect(() => { shown = show }, [show])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])
  useEffect(() => { if (picked) detailRef.current?.focus({ preventScroll: false }) }, [picked])

  const lines = useMemo(() => (lex ? text.split('\n').filter((l) => l.trim()).map((l) => segment(l, lex.lex)) : []), [text, lex])

  async function read(source: ImageBitmap | HTMLImageElement, crop?: Box) {
    const id = ++runId.current
    setPicked(null)
    setPhase({ kind: 'reading', progress: { stage: 'load' } })
    try {
      const [raw, dict] = await Promise.all([
        photoCanvas(source, crop).then((canvas) => readText(canvas, (p) => { if (runId.current === id) setPhase({ kind: 'reading', progress: p }) })),
        loadLexicon(),
      ])
      if (runId.current !== id) return
      setLex(dict)
      setText(cleanOcrText(raw))
      setPhase({ kind: 'done' })
    } catch {
      if (runId.current !== id) return
      setPhase({ kind: 'error', message: navigator.onLine ? CAMERA.failed : CAMERA.offlineFirst })
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    setBox(null)
    setText('')
    const url = URL.createObjectURL(file)
    let bitmap: ImageBitmap | HTMLImageElement
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      bitmap = await new Promise<HTMLImageElement>((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = url })
        .catch(() => { setPhase({ kind: 'error', message: CAMERA.notImage }); return null as unknown as HTMLImageElement })
      if (!bitmap) return
    }
    setPhoto({ url, bitmap })
    void read(bitmap)
  }

  // Drag on the photo to choose the part to read (fractions of the shown photo, so any display size works).
  const at = (e: ReactPointerEvent) => {
    const r = photoRef.current!.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }
  }
  const onDown = (e: ReactPointerEvent) => { if (phase.kind === 'reading') return; (e.target as Element).setPointerCapture?.(e.pointerId); drag.current = at(e); setBox(null) }
  const onMove = (e: ReactPointerEvent) => {
    if (!drag.current) return
    const p = at(e), s = drag.current
    setBox({ x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) })
  }
  const onUp = () => { drag.current = null; setBox((b) => (b && b.w > 0.03 && b.h > 0.02 ? b : null)) }

  const progressLabel = phase.kind === 'reading'
    ? phase.progress.stage === 'load'
      ? CAMERA.loading(phase.progress.progress)
      : CAMERA.reading(phase.progress.progress)
    : ''
  const pct = phase.kind === 'reading' && phase.progress.progress !== undefined ? Math.round(phase.progress.progress * 100) : undefined
  const pickedToken: Token | undefined = picked ? lines[picked.line]?.filter((t) => t.hanzi)[picked.index] : undefined

  return (
    <section className="camera-tool panel" aria-labelledby={`${ids}-h`}>
      <button type="button" className="secondary tools-back" onClick={onBack}>‹ {TOOLS.back}</button>
      <h2 id={`${ids}-h`} tabIndex={-1} ref={headingRef}>{CAMERA.title}</h2>
      <p className="note">{CAMERA.lead}</p>

      <div className="cam-pick">
        <label className="primary cam-file">
          <input type="file" accept="image/*" capture="environment" data-camera="take" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} />
          {CAMERA.take}
        </label>
        <label className="secondary cam-file">
          <input type="file" accept="image/*" data-camera="choose" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} />
          {CAMERA.choose}
        </label>
      </div>
      {!photo && <p className="note">{CAMERA.firstTime}</p>}

      {photo && (
        <>
          <div
            className="cam-photo" ref={photoRef}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          >
            <img src={photo.url} alt={CAMERA.photoAlt} draggable={false} />
            {box && <div className="cam-box" style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` }} aria-hidden="true" />}
          </div>
          <p className="note">{CAMERA.dragHint}</p>
          {box && phase.kind !== 'reading' && (
            <div className="cam-actions">
              <button type="button" className="primary" data-camera="read-part" onClick={() => void read(photo.bitmap, box)}>{CAMERA.readPart}</button>
              <button type="button" className="secondary" onClick={() => { setBox(null); void read(photo.bitmap) }}>{CAMERA.readAll}</button>
            </div>
          )}
        </>
      )}

      <div role="status" aria-live="polite" className="cam-status">
        {phase.kind === 'reading' && (
          <div className="cam-progress">
            <span>{progressLabel}</span>
            <div className="cam-bar" role="progressbar" aria-label={progressLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <span style={{ width: pct === undefined ? undefined : `${pct}%` }} className={pct === undefined ? 'indeterminate' : ''} />
            </div>
          </div>
        )}
        {phase.kind === 'error' && <p className="cam-error">{phase.message}</p>}
        {phase.kind === 'done' && hanziCount(text) === 0 && <p className="cam-error" data-camera="none">{CAMERA.nothing}</p>}
      </div>

      {phase.kind === 'done' && lex && (
        <>
          {!lex.full && <p className="note">{CAMERA.bookOnly}</p>}
          <fieldset className="cam-switches">
            <legend className="dict-label">{CAMERA.showLegend}</legend>
            <label className="cam-switch"><input type="checkbox" role="switch" checked={show.pinyin} onChange={(e) => setShow((s) => ({ ...s, pinyin: e.target.checked }))} /> {CAMERA.pinyin}</label>
            <label className="cam-switch"><input type="checkbox" role="switch" checked={show.english} onChange={(e) => setShow((s) => ({ ...s, english: e.target.checked }))} /> {CAMERA.english}</label>
          </fieldset>
          <p className="note">{CAMERA.tapHint}</p>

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
                        {show.english && <span className="cam-en" lang="en">{s ? short(s.english) : CAMERA.unknownShort}</span>}
                      </button>
                    )
                  })}
                </p>
              )
            })}
          </div>

          {pickedToken && (
            <div className="cam-detail" aria-labelledby={`${ids}-d`}>
              <div className="cam-detail-head">
                <h3 id={`${ids}-d`} tabIndex={-1} ref={detailRef} lang="zh-TW">{pickedToken.text}</h3>
                <button type="button" className="play small" aria-label={`Play ${pickedToken.text}`} onClick={() => { const w = pickedToken.senses?.[0]?.word; if (w) void playWord(w); else speakText(pickedToken.text) }}>▶</button>
              </div>
              {pickedToken.senses?.length ? (
                <ul className="cam-senses">
                  {pickedToken.senses.slice(0, 6).map((s, i) => (
                    <li key={i}>
                      <Reading pinyin={s.pinyin} />
                      <span className="cam-sense-en" lang="en">{s.english}</span>
                      {s.word && <span className="cam-book">{CAMERA.inBooks(placeLabel({ book: s.word.book, lesson: s.word.lesson }))}</span>}
                    </li>
                  ))}
                </ul>
              ) : <p className="note">{CAMERA.unknown}</p>}
              <button type="button" className="secondary" onClick={() => setPicked(null)}>{CAMERA.closeWord}</button>
            </div>
          )}

          <details className="cam-fix">
            <summary>{CAMERA.fixSummary}</summary>
            <label className="dict-label" htmlFor={`${ids}-text`}>{CAMERA.fixLabel}</label>
            <textarea id={`${ids}-text`} lang="zh-TW" rows={4} value={text} onChange={(e) => { setPicked(null); setText(e.target.value) }} />
            <p className="note">{CAMERA.fixHint}</p>
          </details>
        </>
      )}

      <p className="note cam-credit">
        {CEDICT_CREDIT.text} <a href={CEDICT_CREDIT.link} target="_blank" rel="noreferrer">CC-CEDICT</a>, <a href={CEDICT_CREDIT.license} target="_blank" rel="noreferrer">CC BY-SA 4.0</a>. {CAMERA.readerCredit}
      </p>
    </section>
  )
}
