import { useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { CAMERA } from '../lib/labels'
import { CEDICT_CREDIT, loadLexicon } from '../lib/ocr/cedict'
import { charAt, lineRange, textOf, type OcrChar } from '../lib/ocr/layout'
import { closeReader, photoCanvas, pruneToolCache, readText, type ReadProgress } from '../lib/ocr/reader'
import { cleanOcrText, hanziCount, type Lexicon } from '../lib/ocr/words'
import { ReadOut } from './ReadOut'
import { ToolHead } from './ToolHead'
import './tools.css'

/** The photo's greatest height, in % of the screen height (the words below it get the rest of the screen). */
const PHOTO_DVH = 30

type Phase = { kind: 'start' } | { kind: 'reading'; progress: ReadProgress } | { kind: 'done' } | { kind: 'error'; message: string }
/** The chosen characters, first and last index (inclusive) in reading order. */
type Range = { from: number; to: number }

/**
 * The Camera tool: take or choose a photo of printed Chinese; the phone reads the characters (lib/ocr/reader.ts) and marks
 * each one on the photo. Like Google Translate's camera, brush a finger over the text to choose it (everything from the first
 * character touched to the last), or tap a line; everything is chosen at first. The chosen text is read out word by word
 * (ReadOut: pinyin switch, whole-text English translation, tap a word for its meanings) and can be corrected by hand.
 */
export function CameraTool({ onBack }: { onBack: () => void }) {
  const ids = useId()
  const photoRef = useRef<HTMLDivElement>(null)
  const [photo, setPhoto] = useState<{ url: string; bitmap: ImageBitmap | HTMLImageElement; aspect: number } | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'start' })
  const [chars, setChars] = useState<OcrChar[]>([])
  const [range, setRange] = useState<Range | null>(null)
  /** The range being brushed: highlighted live, applied when the finger lifts (so the page below does not jump meanwhile). */
  const [live, setLive] = useState<Range | null>(null)
  /** Hand-corrected text for the current choice (null = as read). */
  const [edited, setEdited] = useState<string | null>(null)
  const [lex, setLex] = useState<{ lex: Lexicon; full: boolean } | null>(null)
  const brush = useRef<{ start: number; moved: boolean; x: number; y: number; range: Range | null } | null>(null)
  const runId = useRef(0)

  useEffect(() => { void pruneToolCache(); return () => closeReader() }, [])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])

  const read = textOf(chars, range?.from ?? 0, range?.to ?? chars.length - 1)
  const text = edited ?? cleanOcrText(read)
  const choose = (r: Range | null) => { setRange(r); setEdited(null) }

  async function readPhoto(source: ImageBitmap | HTMLImageElement) {
    const id = ++runId.current
    setPhase({ kind: 'reading', progress: { stage: 'load' } })
    try {
      const [result, dict] = await Promise.all([
        photoCanvas(source).then((canvas) => readText(canvas, (p) => { if (runId.current === id) setPhase({ kind: 'reading', progress: p }) })),
        loadLexicon(),
      ])
      if (runId.current !== id) return
      setLex(dict)
      setChars(result.chars)
      setPhase({ kind: 'done' })
    } catch {
      if (runId.current !== id) return
      setPhase({ kind: 'error', message: navigator.onLine ? CAMERA.failed : CAMERA.offlineFirst })
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    setPhase({ kind: 'reading', progress: { stage: 'load' } })
    setChars([])
    choose(null)
    const url = URL.createObjectURL(file)
    let bitmap: ImageBitmap | HTMLImageElement
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    } catch {
      bitmap = await new Promise<HTMLImageElement>((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = url })
        .catch(() => { setPhase({ kind: 'error', message: CAMERA.notImage }); return null as unknown as HTMLImageElement })
      if (!bitmap) return
    }
    const w = 'naturalWidth' in bitmap ? bitmap.naturalWidth : bitmap.width
    const h = 'naturalHeight' in bitmap ? bitmap.naturalHeight : bitmap.height
    setPhoto({ url, bitmap, aspect: h / Math.max(1, w) })
    void readPhoto(bitmap)
  }

  // Brushing: the photo's displayed box, the finger as fractions of it, and the character it means.
  const hit = (e: ReactPointerEvent) => {
    const r = photoRef.current!.getBoundingClientRect()
    return charAt(chars, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, r.height / Math.max(1, r.width))
  }
  const onDown = (e: ReactPointerEvent) => {
    if (phase.kind !== 'done' || !chars.length) return
    const i = hit(e)
    brush.current = { start: i, moved: false, x: e.clientX, y: e.clientY, range: null }
    if (i < 0) return
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
  }
  const onMove = (e: ReactPointerEvent) => {
    const b = brush.current
    if (!b) return
    if (!b.moved && Math.hypot(e.clientX - b.x, e.clientY - b.y) < 8) return
    b.moved = true
    const i = hit(e)
    if (i < 0) return
    if (b.start < 0) b.start = i
    b.range = { from: Math.min(b.start, i), to: Math.max(b.start, i) }
    setLive(b.range)
  }
  const onUp = () => {
    const b = brush.current
    brush.current = null
    // Read from the ref: the last move's render may not have happened yet.
    if (b?.range) { choose(b.range); setLive(null); return }
    setLive(null)
    // A tap (no brushing) on a character chooses its whole line.
    if (b && !b.moved && b.start >= 0) {
      const lr = lineRange(chars, chars[b.start].line)
      if (lr) choose({ from: lr[0], to: lr[1] })
    }
  }

  const progressLabel = phase.kind === 'reading'
    ? phase.progress.stage === 'load'
      ? CAMERA.loading(phase.progress.progress)
      : CAMERA.reading(phase.progress.progress)
    : ''
  const pct = phase.kind === 'reading' && phase.progress.progress !== undefined ? Math.round(phase.progress.progress * 100) : undefined
  const shownRange = live ?? range
  const from = shownRange?.from ?? 0, to = shownRange?.to ?? chars.length - 1
  const chosenCount = chars.length ? to - from + 1 : 0

  return (
    <section className="camera-tool panel tool-page" aria-labelledby={`${ids}-h`}>
      <ToolHead id={`${ids}-h`} title={CAMERA.title} onBack={onBack} />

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
      {!photo && (
        <div className="cam-intro">
          <p className="note">{CAMERA.lead}</p>
          <p className="note">{CAMERA.firstTime}</p>
        </div>
      )}

      {photo && (
        <div className={`cam-photo-wrap${phase.kind === 'done' && chars.length ? ' selectable' : ''}`}>
          <div
            className="cam-photo" ref={photoRef} style={{ aspectRatio: `1 / ${photo.aspect}`, width: `min(100%, ${(PHOTO_DVH / photo.aspect).toFixed(2)}dvh)` }}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => { brush.current = null; setLive(null) }}
          >
            <img src={photo.url} alt={CAMERA.photoAlt} draggable={false} />
            {phase.kind === 'done' && chars.map((c, i) => (
              <span
                key={i} aria-hidden="true" data-i={i} data-line={c.line}
                className={`cam-char${i >= from && i <= to ? ' on' : ''}`}
                style={{ left: `${c.box.x * 100}%`, top: `${c.box.y * 100}%`, width: `${c.box.w * 100}%`, height: `${c.box.h * 100}%` }}
              />
            ))}
          </div>
        </div>
      )}
      {phase.kind === 'done' && chars.length > 0 && (
        <div className="cam-choose">
          <span className="cam-count" data-camera="count">{CAMERA.chosen(chosenCount)}</span>
          {range && <button type="button" className="link-btn" data-camera="all" onClick={() => choose(null)}>{CAMERA.selectAll}</button>}
        </div>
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
        {phase.kind === 'done' && hanziCount(read) === 0 && edited === null && <p className="cam-error" data-camera="none">{CAMERA.nothing}</p>}
      </div>

      <div className="tool-scroll">
      {phase.kind === 'done' && chars.length > 0 && <p className="note cam-hint">{CAMERA.brushHint}</p>}
      {phase.kind === 'done' && lex && (chars.length > 0 || edited !== null) && (
        <>
          <ReadOut text={text} lex={lex.lex} full={lex.full} tag="camera" />
          <details className="cam-fix">
            <summary>{CAMERA.fixSummary}</summary>
            <label className="dict-label" htmlFor={`${ids}-text`}>{CAMERA.fixLabel}</label>
            <textarea id={`${ids}-text`} lang="zh-TW" rows={4} value={text} onChange={(e) => setEdited(e.target.value)} />
            <p className="note">{CAMERA.fixHint}</p>
          </details>
        </>
      )}

      <p className="note cam-credit">
        {CEDICT_CREDIT.text} <a href={CEDICT_CREDIT.link} target="_blank" rel="noreferrer">CC-CEDICT</a>, <a href={CEDICT_CREDIT.license} target="_blank" rel="noreferrer">CC BY-SA 4.0</a>. {CAMERA.readerCredit}
      </p>
      </div>
    </section>
  )
}
