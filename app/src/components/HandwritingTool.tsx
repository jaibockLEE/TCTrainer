import { useCallback, useEffect, useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { loadShapes } from '../lib/handwriting/data'
import { recognise, type Point, type Shape } from '../lib/handwriting/match'
import { HANDWRITING, TOOLS } from '../lib/labels'
import { CEDICT_CREDIT, loadLexicon } from '../lib/ocr/cedict'
import { pruneToolCache } from '../lib/ocr/reader'
import type { Lexicon } from '../lib/ocr/words'
import { css } from './exercises/hanziWriter'
import { ReadOut } from './ReadOut'
import './tools.css'

// The written text is kept while the app is open, so leaving the tool and coming back keeps it.
let kept = ''
const MARKS = ['，', '。', '？', '！']

type Load = { kind: 'loading' } | { kind: 'ready'; shapes: Shape[]; lex: Lexicon; full: boolean } | { kind: 'error'; message: string }

/**
 * The Handwriting tool: the text written so far at the top (read out word by word: pinyin, English translation, meanings),
 * a writing square at the bottom. After each stroke the closest characters (lib/handwriting/match.ts, all on the phone) are
 * listed above the square; tapping one adds it to the text and clears the square for the next character.
 */
export function HandwritingTool({ onBack }: { onBack: () => void }) {
  const ids = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [text, setText] = useState(kept)
  const [strokes, setStrokes] = useState<Point[][]>([])
  const [candidates, setCandidates] = useState<string[]>([])
  const [size, setSize] = useState(300)
  const current = useRef<Point[] | null>(null)

  useEffect(() => { kept = text }, [text])

  const start = useCallback(() => {
    Promise.all([loadShapes(), loadLexicon()]).then(
      ([shapes, dict]) => setLoad({ kind: 'ready', shapes, lex: dict.lex, full: dict.full }),
      () => setLoad({ kind: 'error', message: navigator.onLine ? HANDWRITING.failed : HANDWRITING.offlineFirst }),
    )
  }, [])
  useEffect(() => { headingRef.current?.focus({ preventScroll: true }); void pruneToolCache(); start() }, [start])

  // The square: as wide as the panel, at most 340 px, and never taller than about 45% of the screen.
  useEffect(() => {
    const el = boxRef.current
    if (!el) return
    const fit = () => setSize(Math.max(180, Math.min(el.clientWidth, 340, Math.round(window.innerHeight * 0.45))))
    fit()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null
    ro?.observe(el)
    window.addEventListener('resize', fit)
    return () => { ro?.disconnect(); window.removeEventListener('resize', fit) }
  }, [])

  // Draws the guide lines (a 米 grid) and every stroke.
  const draw = useCallback((all: Point[][]) => {
    const c = canvasRef.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    if (c.width !== Math.round(size * dpr)) { c.width = Math.round(size * dpr); c.height = Math.round(size * dpr) }
    const g = c.getContext('2d')
    if (!g) return
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, size, size)
    g.strokeStyle = css('--border') || '#ccc'
    g.lineWidth = 1
    g.setLineDash([6, 6])
    g.beginPath()
    g.moveTo(size / 2, 0); g.lineTo(size / 2, size); g.moveTo(0, size / 2); g.lineTo(size, size / 2)
    g.moveTo(0, 0); g.lineTo(size, size); g.moveTo(size, 0); g.lineTo(0, size)
    g.stroke()
    g.setLineDash([])
    g.strokeStyle = css('--text') || '#000'
    g.lineWidth = Math.max(4, size / 32)
    g.lineCap = 'round'
    g.lineJoin = 'round'
    for (const s of all) {
      if (!s.length) continue
      g.beginPath()
      g.moveTo(s[0].x, s[0].y)
      if (s.length === 1) g.lineTo(s[0].x + 0.1, s[0].y)
      for (const p of s.slice(1)) g.lineTo(p.x, p.y)
      g.stroke()
    }
  }, [size])
  useEffect(() => { draw(strokes) }, [draw, strokes, load.kind])

  const ready = load.kind === 'ready'
  const update = (next: Point[][]) => {
    setStrokes(next)
    setCandidates(ready && next.length ? recognise(next, load.shapes, 8) : [])
  }

  const at = (e: ReactPointerEvent): Point => {
    const r = canvasRef.current!.getBoundingClientRect()
    return { x: ((e.clientX - r.left) / r.width) * size, y: ((e.clientY - r.top) / r.height) * size }
  }
  const onDown = (e: ReactPointerEvent) => {
    if (!ready) return
    e.preventDefault()
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
    current.current = [at(e)]
    draw([...strokes, current.current])
  }
  const onMove = (e: ReactPointerEvent) => {
    if (!current.current) return
    const p = at(e)
    const last = current.current[current.current.length - 1]
    if (Math.hypot(p.x - last.x, p.y - last.y) < 2) return
    current.current.push(p)
    draw([...strokes, current.current])
  }
  const onUp = () => {
    const s = current.current
    current.current = null
    if (s) update([...strokes, s])
  }

  const add = (piece: string) => { setText((t) => t + piece); update([]) }

  return (
    <section className="handwriting-tool panel" aria-labelledby={`${ids}-h`}>
      <button type="button" className="secondary tools-back" onClick={onBack}>‹ {TOOLS.back}</button>
      <h2 id={`${ids}-h`} tabIndex={-1} ref={headingRef}>{HANDWRITING.title}</h2>
      <p className="note">{HANDWRITING.lead}</p>

      <div className="hw-text" aria-label={HANDWRITING.yourText} role="group">
        {load.kind === 'ready' && text
          ? <ReadOut text={text} lex={load.lex} full={load.full} tag="handwriting" />
          : <p className="note hw-empty" data-hw="empty">{HANDWRITING.empty}</p>}
        <div className="hw-edit">
          <button type="button" className="secondary" data-hw="delete" disabled={!text} onClick={() => setText((t) => [...t].slice(0, -1).join(''))}>⌫ {HANDWRITING.deleteLast}</button>
          <button type="button" className="secondary" data-hw="clear-all" disabled={!text} onClick={() => setText('')}>{HANDWRITING.clearAll}</button>
        </div>
      </div>

      <div role="status" aria-live="polite" className="cam-status">
        {load.kind === 'loading' && <p className="note">{HANDWRITING.loading}</p>}
        {load.kind === 'error' && (
          <div>
            <p className="cam-error">{load.message}</p>
            <button type="button" className="secondary hw-retry" onClick={() => { setLoad({ kind: 'loading' }); start() }}>{HANDWRITING.retry}</button>
          </div>
        )}
      </div>
      {load.kind === 'loading' && <p className="note">{HANDWRITING.firstTime}</p>}

      <div className="hw-pad-area">
        <div className="hw-candidates" role="group" aria-label={HANDWRITING.candidates} lang="zh-TW">
          {candidates.length
            ? candidates.map((ch, i) => (
              <button type="button" key={`${ch}-${i}`} className={`hw-candidate${i === 0 ? ' first' : ''}`} aria-label={HANDWRITING.add(ch)} data-candidate={ch} onClick={() => add(ch)}>{ch}</button>
            ))
            : <span className="note hw-cand-hint">{HANDWRITING.candidatesHint}</span>}
        </div>
        <div className="hw-box" ref={boxRef}>
          <canvas
            ref={canvasRef} className={`hw-pad${ready ? '' : ' off'}`} role="img" aria-label={HANDWRITING.pad} data-hw="pad"
            style={{ width: size, height: size }}
            onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          />
        </div>
        <div className="hw-tools">
          <button type="button" className="secondary" data-hw="undo" disabled={!strokes.length} onClick={() => update(strokes.slice(0, -1))}>{HANDWRITING.undoStroke}</button>
          <button type="button" className="secondary" data-hw="clear" disabled={!strokes.length} onClick={() => update([])}>{HANDWRITING.clearPad}</button>
        </div>
        <div className="hw-marks" role="group" aria-label={HANDWRITING.punctuation} lang="zh-TW">
          {MARKS.map((m) => <button type="button" key={m} className="secondary hw-mark" aria-label={HANDWRITING.addMark(m)} onClick={() => setText((t) => t + m)}>{m}</button>)}
        </div>
      </div>

      <p className="note cam-credit">
        {HANDWRITING.credit} {CEDICT_CREDIT.text} <a href={CEDICT_CREDIT.link} target="_blank" rel="noreferrer">CC-CEDICT</a>, <a href={CEDICT_CREDIT.license} target="_blank" rel="noreferrer">CC BY-SA 4.0</a>.
      </p>
    </section>
  )
}
