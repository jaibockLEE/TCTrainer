import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { CAMERA } from '../lib/labels'
import { loadLexicon } from '../lib/ocr/cedict'
import { charAt, lineRange, mergeRead, textOf, visiblePart, type Box, type OcrChar } from '../lib/ocr/layout'
import { closeReader, photoCanvas, pruneToolCache, readText, rereadScale, type ReadProgress } from '../lib/ocr/reader'
import { cleanOcrText, hanziCount, type Lexicon } from '../lib/ocr/words'
import { ReadOut } from './ReadOut'
import { ToolHead } from './ToolHead'
import './tools.css'

/** The photo's greatest height, in % of the screen height (the words below it get the rest of the screen). */
const PHOTO_DVH = 30
/** Zoom: 1x (the whole photo) up to MAX_ZOOM; the buttons step by ZOOM_STEP. */
const MAX_ZOOM = 6
const ZOOM_STEP = 1.5
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(1, z))

type Phase = { kind: 'start' } | { kind: 'reading'; progress: ReadProgress; again?: boolean } | { kind: 'done' } | { kind: 'error'; message: string }
/** The chosen characters, first and last index (inclusive) in reading order. */
type Range = { from: number; to: number }
type Pt = { x: number; y: number }

/**
 * The Camera tool: take or choose a photo of printed Chinese; the phone reads the characters (lib/ocr/reader.ts) and marks
 * each one on the photo. Like Google Translate's camera, brush a finger over the text to choose it (everything from the first
 * character touched to the last), or tap a line; everything is chosen at first. The chosen text is read out word by word
 * (ReadOut: pinyin switch, whole-text English translation, tap a word for its meanings) and can be corrected by hand.
 * The photo zooms (pinch, or the - / + buttons) inside its box; zoomed in, a finger dragged from outside the text pans, and
 * "Read this part again" reads just the part on screen, enlarged, which finds small or faint characters the first read missed.
 */
export function CameraTool({ onBack }: { onBack: () => void }) {
  const ids = useId()
  const photoRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<HTMLDivElement>(null)
  const [photo, setPhoto] = useState<{ url: string; bitmap: ImageBitmap | HTMLImageElement; aspect: number } | null>(null)
  const [phase, setPhase] = useState<Phase>({ kind: 'start' })
  const [chars, setChars] = useState<OcrChar[]>([])
  const [range, setRange] = useState<Range | null>(null)
  /** The range being brushed: highlighted live, applied when the finger lifts (so the page below does not jump meanwhile). */
  const [live, setLive] = useState<Range | null>(null)
  /** Hand-corrected text for the current choice (null = as read). */
  const [edited, setEdited] = useState<string | null>(null)
  const [lex, setLex] = useState<{ lex: Lexicon; full: boolean } | null>(null)
  const [zoom, setZoom] = useState(1)
  /** What the last "Read this part again" did, said politely. */
  const [againNote, setAgainNote] = useState('')
  const brush = useRef<{ start: number; moved: boolean; x: number; y: number; range: Range | null; pan?: { left: number; top: number } } | null>(null)
  const pointers = useRef(new Map<number, Pt>())
  /** A two-finger pinch: the zoom and finger spread it started with, and the photo point (fractions) under the fingers. */
  const pinch = useRef<{ d0: number; z0: number; fx: number; fy: number } | null>(null)
  /** Where to scroll once a new zoom has been laid out: keep photo point (fx, fy) under view point (vx, vy). */
  const pendingScroll = useRef<{ fx: number; fy: number; vx: number; vy: number } | null>(null)
  const runId = useRef(0)

  useEffect(() => { void pruneToolCache(); return () => closeReader() }, [])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])

  useLayoutEffect(() => {
    const p = pendingScroll.current, v = viewRef.current, ph = photoRef.current
    if (!p || !v || !ph) return
    pendingScroll.current = null
    v.scrollLeft = p.fx * ph.offsetWidth - p.vx
    v.scrollTop = p.fy * ph.offsetHeight - p.vy
  }, [zoom])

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

  /** Reads only the part of the photo on screen (enlarged), and puts what it finds in place of what was there. */
  async function readAgain() {
    const v = viewRef.current, ph = photoRef.current
    if (!photo || !v || !ph) return
    // What is on screen, read with a margin of about one and a half characters so characters on its edge are read whole.
    const shown: Box = visiblePart(v, { width: ph.offsetWidth, height: ph.offsetHeight })
    const hs = chars.map((c) => c.box.h).sort((a, b) => a - b)
    const m = 1.5 * (hs[hs.length >> 1] ?? 0.03)
    const mx = m * photo.aspect, my = m
    const x0 = Math.max(0, shown.x - mx), y0 = Math.max(0, shown.y - my)
    const crop: Box = { x: x0, y: y0, w: Math.min(1, shown.x + shown.w + mx) - x0, h: Math.min(1, shown.y + shown.h + my) - y0 }
    const id = ++runId.current
    const before = chars.length
    setAgainNote('')
    setPhase({ kind: 'reading', progress: { stage: 'read' }, again: true })
    try {
      // Enlarged so the characters come out at a size the reader likes (the first read shrank big photos to 2000 px).
      const H = 'naturalHeight' in photo.bitmap ? photo.bitmap.naturalHeight : photo.bitmap.height
      const canvas = await photoCanvas(photo.bitmap, crop, 3000, rereadScale(chars.map((c) => c.box.h), H))
      const result = await readText(canvas, (p) => { if (runId.current === id) setPhase({ kind: 'reading', progress: p, again: true }) })
      if (runId.current !== id) return
      const merged = mergeRead(chars, result.chars, crop, shown)
      setChars(merged)
      choose(null)
      setAgainNote(CAMERA.readAgainDone(merged.length - before))
      setPhase({ kind: 'done' })
    } catch {
      if (runId.current !== id) return
      setPhase({ kind: 'done' })
      setAgainNote(CAMERA.failed)
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return
    setPhase({ kind: 'reading', progress: { stage: 'load' } })
    setChars([])
    choose(null)
    setZoom(1)
    setAgainNote('')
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

  /** Zooms to `z`, keeping the photo point under view point (vx, vy) (default: the middle of the view) where it is. */
  const zoomTo = (z: number, vx?: number, vy?: number) => {
    const v = viewRef.current, ph = photoRef.current
    const nz = clampZoom(z)
    if (!v || !ph) { setZoom(nz); return }
    const x = vx ?? v.clientWidth / 2, y = vy ?? v.clientHeight / 2
    const fx = (v.scrollLeft + x) / Math.max(1, ph.offsetWidth), fy = (v.scrollTop + y) / Math.max(1, ph.offsetHeight)
    pendingScroll.current = { fx, fy, vx: x, vy: y }
    if (nz === zoom) { v.scrollLeft = fx * ph.offsetWidth - x; v.scrollTop = fy * ph.offsetHeight - y; pendingScroll.current = null }
    else setZoom(nz)
  }

  // Brushing: the photo's displayed box, the finger as fractions of it, and the character it means.
  const selectable = phase.kind === 'done' && chars.length > 0
  const hit = (e: { clientX: number; clientY: number }) => {
    const r = photoRef.current!.getBoundingClientRect()
    return charAt(chars, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, r.height / Math.max(1, r.width))
  }
  const pair = () => [...pointers.current.values()].slice(0, 2) as [Pt, Pt]
  const onDown = (e: ReactPointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    try { (e.currentTarget as Element).setPointerCapture?.(e.pointerId) } catch { /* not an active pointer: nothing to capture */ }
    const v = viewRef.current, ph = photoRef.current
    if (pointers.current.size === 2 && v && ph) {
      // Two fingers: pinch to zoom (and move the photo); whatever the first finger was brushing is dropped.
      brush.current = null
      setLive(null)
      const [a, b] = pair()
      const r = v.getBoundingClientRect()
      const mx = (a.x + b.x) / 2 - r.left, my = (a.y + b.y) / 2 - r.top
      pinch.current = { d0: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), z0: zoom, fx: (v.scrollLeft + mx) / ph.offsetWidth, fy: (v.scrollTop + my) / ph.offsetHeight }
      return
    }
    if (pointers.current.size > 1) return
    const i = selectable ? hit(e) : -1
    // Zoomed in, a drag that starts away from the text moves the photo.
    const pan = zoom > 1 && i < 0 && v ? { left: v.scrollLeft, top: v.scrollTop } : undefined
    brush.current = { start: i, moved: false, x: e.clientX, y: e.clientY, range: null, pan }
  }
  const onMove = (e: ReactPointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    const v = viewRef.current
    const pz = pinch.current
    if (pz && pointers.current.size >= 2 && v) {
      const [a, b] = pair()
      const r = v.getBoundingClientRect()
      const nz = clampZoom(pz.z0 * Math.hypot(a.x - b.x, a.y - b.y) / pz.d0)
      const vx = (a.x + b.x) / 2 - r.left, vy = (a.y + b.y) / 2 - r.top
      pendingScroll.current = { fx: pz.fx, fy: pz.fy, vx, vy }
      if (nz !== zoom) setZoom(nz)
      else { const ph = photoRef.current!; v.scrollLeft = pz.fx * ph.offsetWidth - vx; v.scrollTop = pz.fy * ph.offsetHeight - vy; pendingScroll.current = null }
      return
    }
    const b = brush.current
    if (!b) return
    if (!b.moved && Math.hypot(e.clientX - b.x, e.clientY - b.y) < 8) return
    b.moved = true
    if (b.pan && v) {
      v.scrollLeft = b.pan.left - (e.clientX - b.x)
      v.scrollTop = b.pan.top - (e.clientY - b.y)
      return
    }
    if (!selectable) return
    const i = hit(e)
    if (i < 0) return
    if (b.start < 0) b.start = i
    b.range = { from: Math.min(b.start, i), to: Math.max(b.start, i) }
    setLive(b.range)
  }
  const onUp = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pinch.current) { if (pointers.current.size < 2) pinch.current = null; return }
    const b = brush.current
    brush.current = null
    if (!b || b.pan) { setLive(null); return }
    // Read from the ref: the last move's render may not have happened yet.
    if (b.range) { choose(b.range); setLive(null); return }
    setLive(null)
    // A tap (no brushing) on a character chooses its whole line.
    if (!b.moved && b.start >= 0) {
      const lr = lineRange(chars, chars[b.start].line)
      if (lr) choose({ from: lr[0], to: lr[1] })
    }
  }
  const onCancel = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId)
    if (pointers.current.size < 2) pinch.current = null
    brush.current = null
    setLive(null)
  }

  const progressLabel = phase.kind === 'reading'
    ? phase.again
      ? CAMERA.readingAgain
      : phase.progress.stage === 'load'
        ? CAMERA.loading(phase.progress.progress)
        : CAMERA.reading(phase.progress.progress)
    : ''
  const pct = phase.kind === 'reading' && phase.progress.progress !== undefined ? Math.round(phase.progress.progress * 100) : undefined
  const shownRange = live ?? range
  const from = shownRange?.from ?? 0, to = shownRange?.to ?? chars.length - 1
  const chosenCount = chars.length ? to - from + 1 : 0
  const zoomLabel = `${Math.round(zoom * 10) / 10}×`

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
        <div className={`cam-photo-wrap${selectable ? ' selectable' : ''}${zoom > 1 ? ' zoomed' : ''}`}>
          <div
            className="cam-view" ref={viewRef} data-camera="view" data-zoom={zoom.toFixed(2)}
            style={{ aspectRatio: `1 / ${photo.aspect}`, width: `min(100%, ${(PHOTO_DVH / photo.aspect).toFixed(2)}dvh)` }}
          >
            <div
              className="cam-photo" ref={photoRef} style={{ aspectRatio: `1 / ${photo.aspect}`, width: `${zoom * 100}%` }}
              onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}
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
        </div>
      )}
      {photo && (phase.kind === 'done' || phase.kind === 'reading') && (
        <div className="cam-choose">
          <span className="cam-count" data-camera="count">{selectable ? CAMERA.chosen(chosenCount) : ''}</span>
          {selectable && range && <button type="button" className="link-btn" data-camera="all" onClick={() => choose(null)}>{CAMERA.selectAll}</button>}
          <span className="cam-zoom" role="group" aria-label={CAMERA.zoomGroup}>
            <button type="button" className="secondary cam-zoom-btn" data-camera="zoom-out" onClick={() => zoomTo(zoom / ZOOM_STEP)} disabled={zoom <= 1} aria-label={CAMERA.zoomOut}>−</button>
            <span className="cam-zoom-level" aria-live="polite">{zoomLabel}</span>
            <button type="button" className="secondary cam-zoom-btn" data-camera="zoom-in" onClick={() => zoomTo(zoom * ZOOM_STEP)} disabled={zoom >= MAX_ZOOM} aria-label={CAMERA.zoomIn}>+</button>
          </span>
        </div>
      )}
      {photo && zoom > 1 && phase.kind === 'done' && (
        <button type="button" className="secondary cam-again" data-camera="again" onClick={() => void readAgain()}>{CAMERA.readAgain}</button>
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
        {phase.kind === 'done' && againNote && <p className="note cam-again-note" data-camera="again-note">{againNote}</p>}
        {phase.kind === 'done' && hanziCount(read) === 0 && edited === null && <p className="cam-error" data-camera="none">{CAMERA.nothing}</p>}
      </div>

      <div className="tool-scroll">
      {phase.kind === 'done' && <p className="note cam-hint">{chars.length > 0 ? CAMERA.brushHint : ''} {CAMERA.zoomHint}</p>}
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

      </div>
    </section>
  )
}
