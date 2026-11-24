// word-order: build the sentence in the answer line from the word bank. Response: { placed: Seg[] } in line order, so
// grading (and "So close!") only ever sees the final order. Exposes Check via setCheckable (or an inline button).
//
// Ways to build the line (all end in the same `order` state):
//   - Tap (the accessible baseline, unchanged): tap a bank tile to add it at the END of the line; tap a placed tile to
//     return it to the bank; Backspace removes the last placed tile. Taps alone can build any order (2.5.7 single-pointer).
//   - Drag (pointer events: mouse, pen, touch): press a tile and move more than a few px (lib/lesson/tileMove.ts
//     DRAG_THRESHOLD; less is still a tap). Like Duolingo: a copy that looks like the tile follows the pointer (above a
//     finger); a bank tile's own slot stays as an empty placeholder; a placed tile leaves the line at once (the line
//     closes up). Over the answer line the words slide apart (FLIP, 150 ms) to open a real gap of the tile's size
//     (`.st-wo-gap`) where it will land; moving along the line moves the gap, leaving the line closes it. Drop:
//       bank tile over the line   -> inserted at that gap (start, between two words or end);
//       placed tile over the line -> moved to that gap;
//       placed tile anywhere else -> back to the bank;  bank tile elsewhere -> back to its slot.
//     The tile then glides from where it was let go into its slot. Escape or a cancelled pointer aborts.
//     Tiles have touch-action: none, so a finger drag does not scroll the page. No motion under prefers-reduced-motion.
//   - Keyboard: on a focused placed tile, Alt+Left / Alt+Right moves it one place, Alt+Home / Alt+End to the start / end.
//     Focus stays on the moved tile. Every move, drag insert and drag removal is announced in a polite status region.
// The pointer is followed imperatively (refs + window listeners; the copy moves by transform). The step re-renders only
// when the gap moves (`preview` state); the line is rendered from it (placeholder in, a dragged placed tile out).
//
// "So close!" -> Try again: the host remounts the step with `tried` (the answer line it just held back). The line starts
// as it was submitted (lib/lesson/tiles.ts keysForPlaced), so the learner only moves a few words. Check with exactly that
// line again (sameArrangement) is not answered: a polite note under the bank says so (no grading, nothing counted) and
// goes as soon as the line changes. Any other line is answered as usual.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { tr } from '../../../lib/i18n'
import { gradesPunctuation } from '../../../lib/lesson/grade'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { dropAt, gapAt, gapSlot, isOver, moveKey, passedThreshold, removeKey, type Box } from '../../../lib/lesson/tileMove'
import type { Seg } from '../../../lib/lesson/types'
import { isPunctTile, keysForPlaced, missingBankKeys, missingTiles, MISSING_LABEL, sameArrangement, type PlacedLine, tileFeedback } from '../../../lib/lesson/tiles'
import { showReading } from './reading'
import {
  ClipControls, Mixed, Prompt, TextHint, TileBank, useCheckable, useClip, useStopwatch, usePromptFocus,
  useTextHint, type StepProps, type Tile,
} from './common'

type Step = Extract<ExerciseStep, { type: 'word-order' }>

/** Slack (px) around the answer line that still counts as dropping on it. */
const LINE_SLACK = 14
/** How long tiles slide when the gap opens, moves or closes, and when a dropped tile settles (ms). */
const SLIDE_MS = 150

interface Drag {
  key: string
  fromLine: boolean
  pointerId: number
  pointerType: string
  x0: number
  y0: number
  /** Pointer offset inside the tile, so the floating copy does not jump. */
  offX: number
  offY: number
  tile: HTMLElement
  active: boolean
  float: HTMLElement | null
  /** Gap index in the line WITHOUT the dragged tile, or null when not over the line. */
  gap: number | null
}

/** What the line shows while a drag is on: `fromLine` keeps the key out of the line, `gap` opens a w x h px slot. */
interface Preview { key: string; fromLine: boolean; gap: number | null; w: number; h: number }

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/** An element's layout box in client coordinates, ignoring its own transform (a sliding tile counts where it is going). */
function layoutBox(el: HTMLElement): Box {
  const p = el.offsetParent as HTMLElement | null
  const pr = p?.getBoundingClientRect()
  return {
    left: (pr?.left ?? 0) + (p?.clientLeft ?? 0) + el.offsetLeft, top: (pr?.top ?? 0) + (p?.clientTop ?? 0) + el.offsetTop,
    width: el.offsetWidth, height: el.offsetHeight,
  }
}

/** Slides `el` from (dx, dy) px away back into its place (inline styles only, cleared when done). */
const slides = new WeakMap<HTMLElement, number>()
function slideFrom(el: HTMLElement, dx: number, dy: number, lift = false) {
  const n = (slides.get(el) ?? 0) + 1
  slides.set(el, n)
  el.style.transition = 'none'
  el.style.transform = `translate(${dx}px, ${dy}px)`
  // A gliding tile passes over other tiles: it ignores taps until it lands, so a quick next tap reaches the tile under it.
  if (lift) { el.style.zIndex = '21'; el.style.pointerEvents = 'none' }
  void el.offsetWidth // commit the start position before transitioning away from it
  el.style.transition = `transform ${SLIDE_MS}ms ease-out`
  el.style.transform = ''
  const done = () => {
    el.removeEventListener('transitionend', done)
    if (slides.get(el) !== n) return // a newer slide took over
    el.style.transition = ''
    el.style.zIndex = ''
    el.style.pointerEvents = ''
  }
  el.addEventListener('transitionend', done)
  setTimeout(done, SLIDE_MS + 80)
}

export interface WordOrderProps extends StepProps<Step> {
  /**
   * The answer line already submitted on this showing ("So close!", then Try again): the line starts with it, and Check
   * with exactly that line is refused with a note instead of being answered. Read at mount only.
   */
  tried?: PlacedLine | null
}

export function WordOrder({ step, player, onAnswer, feedback, setCheckable, autoPlay = true, tried = null }: WordOrderProps) {
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  const graded = feedback !== null
  const bank = useMemo<Tile[]>(() => step.bank.map((seg, i) => ({ key: String(i), seg })), [step.bank])
  const [order, setOrder] = useState<string[]>(() => (tried ? keysForPlaced(step.bank, tried) : [])) // bank keys in placed order
  /** The line (by identity) on which Check was refused as already tried: the note shows until the line changes. */
  const [refused, setRefused] = useState<string[] | null>(null)
  const repeat = refused !== null && refused === order && !graded
  const [said, setSaid] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const lineRef = useRef<HTMLDivElement>(null)
  const bankRef = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  /** Where each line tile was on screen just before a drag changed the line (FLIP "first"), by key. */
  const flipFrom = useRef<Map<string, DOMRect> | null>(null)
  /** A dropped tile to glide from the floating copy's rect into its slot (in the line, or back in the bank). */
  const settle = useRef<{ key: string; to: 'line' | 'bank'; from: DOMRect } | null>(null)
  const suppressClick = useRef(false)
  const focusAfter = useRef<string | null>(null)
  const orderRef = useRef(order)
  useLayoutEffect(() => { orderRef.current = order }, [order])
  const hintId = useId()
  const audioPrompt = 'audio' in step.prompt ? step.prompt : null
  const answerText = step.answer.map((s) => s.h).join('')
  const clip = useClip(player, audioPrompt?.audio, audioPrompt?.tts ?? answerText, audioPrompt !== null && autoPlay)
  const hint = useTextHint(clip.replays, graded)

  const place = useCallback((key: string) => setOrder((o) => (o.includes(key) ? o : [...o, key])), [])
  const unplace = useCallback((key: string) => setOrder((o) => o.filter((k) => k !== key)), [])
  const wordOf = useCallback((key: string) => bank[Number(key)]?.seg.h ?? '', [bank])
  const locked = useCallback(() => graded || !!root.current?.closest('[inert]'), [graded])

  // Backspace removes the last word with the same glide as a tap (the handler is defined below, after the drag helpers).
  const tapUnplaceRef = useRef<(key: string) => void>(() => {})
  useEffect(() => {
    if (graded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Backspace' || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      // Held for "So close!" (the host made the question inert): the answer stays as it was until Try again.
      if (root.current?.closest('[inert]')) return
      e.preventDefault()
      const last = orderRef.current.at(-1)
      if (last !== undefined) tapUnplaceRef.current(last)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [graded])

  // ---- drag and drop ---------------------------------------------------------------------------------------------
  /** The rendered line tiles in order: one per placed key (a dragged one included), never the gap placeholder. */
  const lineTiles = (): HTMLElement[] => [...(lineRef.current?.querySelectorAll<HTMLElement>('.st-tiles > .st-tile') ?? [])]
  const tilesOf = (group: Element): HTMLElement[] => [...group.children].filter((c): c is HTMLElement => c.classList.contains('st-tile'))

  /** Remembers where the line tiles are on screen now, so the next render slides them from there. */
  const snapshot = () => {
    if (reducedMotion()) return
    const o = orderRef.current, m = new Map<string, DOMRect>()
    lineTiles().forEach((el, i) => { if (o[i] !== undefined && el.offsetParent) m.set(o[i], el.getBoundingClientRect()) })
    flipFrom.current = m
  }
  const showPreview = (p: Preview | null) => { snapshot(); setPreview(p) }

  // Taps glide like Duolingo: a bank word slides into the answer line, a tapped answer word slides back to its bank
  // place, and the answer's other words close up (the same FLIP as a drop; snaps under reduced motion).
  const bankTileEl = (key: string): HTMLElement | undefined => {
    const g = bankRef.current?.querySelector('.st-tiles')
    return g ? tilesOf(g)[Number(key)] : undefined
  }
  const tapPlace = (key: string) => {
    if (!reducedMotion() && !orderRef.current.includes(key)) {
      const el = bankTileEl(key)
      if (el) { snapshot(); settle.current = { key, to: 'line', from: el.getBoundingClientRect() } }
    }
    place(key)
  }
  const tapUnplace = (key: string) => {
    if (!reducedMotion()) {
      const el = lineTiles()[orderRef.current.indexOf(key)]
      if (el) { snapshot(); settle.current = { key, to: 'bank', from: el.getBoundingClientRect() } }
    }
    unplace(key)
  }
  useLayoutEffect(() => { tapUnplaceRef.current = tapUnplace })

  // Window listeners need stable identities (to remove them); each forwards to the latest closure in `latest`.
  const latest = useRef<{ onMove: (e: PointerEvent) => void; onUp: (e: PointerEvent) => void; onCancel: () => void; onEsc: (e: KeyboardEvent) => void } | null>(null)
  const [on] = useState(() => ({
    move: (e: PointerEvent) => latest.current?.onMove(e),
    up: (e: PointerEvent) => latest.current?.onUp(e),
    cancel: () => latest.current?.onCancel(),
    esc: (e: KeyboardEvent) => latest.current?.onEsc(e),
  }))

  const endDrag = useCallback(() => {
    const d = drag.current
    drag.current = null
    if (!d) return
    d.float?.remove()
    d.tile.classList.remove('st-wo-lifted')
    root.current?.classList.remove('st-wo-dragging')
    if (d.active) setPreview(null)
    window.removeEventListener('pointermove', on.move)
    window.removeEventListener('pointerup', on.up)
    window.removeEventListener('pointercancel', on.cancel)
    window.removeEventListener('keydown', on.esc, true)
    window.removeEventListener('blur', on.cancel)
  }, [on])

  /** Applies the drop; returns where the tile ends up. */
  const commit = (d: Drag): 'line' | 'bank' => {
    const o = orderRef.current
    const h = wordOf(d.key)
    const to = d.gap !== null ? 'line' : 'bank'
    let next: string[] | null = null
    if (d.gap !== null) next = dropAt(o, d.key, d.gap)
    else if (d.fromLine) next = removeKey(o, d.key)
    if (!next || next.join() === o.join()) return to
    setOrder(next)
    const at = next.indexOf(d.key) + 1
    if (d.gap === null) setSaid(tr(`Removed ${h}.`, `已移除「${h}」。`))
    else if (d.fromLine) setSaid(tr(`Moved ${h} to place ${at} of ${next.length}.`, `已將「${h}」移到第 ${at} 個位置，共 ${next.length} 個。`))
    else setSaid(tr(`Added ${h} at place ${at} of ${next.length}.`, `已將「${h}」放在第 ${at} 個位置，共 ${next.length} 個。`))
    return to
  }

  const onMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    if (!d.active) {
      if (!passedThreshold(e.clientX - d.x0, e.clientY - d.y0, d.pointerType)) return
      const host = root.current
      if (!host || locked()) { endDrag(); return }
      d.active = true
      const r = d.tile.getBoundingClientRect()
      const f = document.createElement('div')
      f.className = `${d.tile.className} st-wo-float`
      f.setAttribute('aria-hidden', 'true')
      f.innerHTML = d.tile.innerHTML
      f.style.width = `${r.width}px`
      f.style.height = `${r.height}px`
      // The copy lives outside the bank or line, so rules scoped to them (padding, the one-screen font scale) don't reach it:
      // take the tile's own computed box and type sizes, so the copy has exactly the tile's shape and never re-wraps.
      const cs = getComputedStyle(d.tile)
      f.style.boxSizing = 'border-box'
      f.style.padding = cs.padding
      f.style.fontSize = cs.fontSize
      f.style.whiteSpace = 'nowrap'
      f.style.minWidth = '0'
      const src = d.tile.querySelectorAll<HTMLElement>('*'), dst = f.querySelectorAll<HTMLElement>('*')
      src.forEach((el, i) => {
        const to = dst[i]
        if (!to) return
        const s = getComputedStyle(el)
        to.style.fontSize = s.fontSize
        to.style.lineHeight = s.lineHeight
        to.style.whiteSpace = 'nowrap'
      })
      host.appendChild(f)
      d.float = f
      host.classList.add('st-wo-dragging')
      if (d.fromLine) {
        // The placed tile leaves the line; a gap stays open where it was until the pointer moves it.
        const from = orderRef.current.indexOf(d.key)
        d.gap = from
        showPreview({ key: d.key, fromLine: true, gap: from, w: r.width, h: r.height })
      } else {
        d.tile.classList.add('st-wo-lifted')
        setPreview({ key: d.key, fromLine: false, gap: null, w: r.width, h: r.height })
      }
    }
    e.preventDefault()
    const host = root.current, line = lineRef.current
    if (!host || !line || !d.float) return
    const hr = host.getBoundingClientRect()
    d.float.style.transform = `translate(${e.clientX - hr.left - d.offX}px, ${e.clientY - hr.top - d.offY}px)`
    let gap: number | null = null
    if (isOver(layoutBox(line), e.clientX, e.clientY, LINE_SLACK)) {
      // Against the line's tiles without the dragged one and without the open gap (tileMove.ts: no flicker).
      const boxes = lineTiles().filter((t) => t !== d.tile && t.offsetParent).map(layoutBox)
      gap = gapAt(boxes, e.clientX, e.clientY).index
    }
    if (gap !== d.gap) {
      d.gap = gap
      showPreview({ key: d.key, fromLine: d.fromLine, gap, w: parseFloat(d.float.style.width), h: parseFloat(d.float.style.height) })
    }
    d.float.classList.toggle('st-wo-float-out', d.fromLine && gap === null)
  }
  const onUp = (e: PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    if (d.active) {
      // The click that may follow this pointerup is part of the drag, not a tap.
      suppressClick.current = true
      setTimeout(() => { suppressClick.current = false }, 0)
      if (!locked()) {
        const from = d.float?.getBoundingClientRect()
        const to = commit(d)
        snapshot()
        if (from && !reducedMotion()) settle.current = { key: d.key, to, from }
      }
    }
    endDrag()
  }
  const onCancel = () => { if (drag.current) endDrag() }
  const onEsc = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !drag.current?.active) return
    e.preventDefault()
    e.stopPropagation()
    endDrag()
  }
  useLayoutEffect(() => { latest.current = { onMove, onUp, onCancel, onEsc } })
  useEffect(() => endDrag, [endDrag])
  useEffect(() => { if (graded) endDrag() }, [graded, endDrag])

  const onPointerDown = (e: ReactPointerEvent) => {
    if (drag.current || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0) || locked()) return
    const tile = (e.target as Element).closest<HTMLElement>('button.st-tile')
    if (!tile || tile.matches(':disabled')) return
    const group = tile.parentElement
    if (!group) return
    const idx = tilesOf(group).indexOf(tile)
    let key: string | undefined
    let fromLine = false
    if (lineRef.current?.contains(group)) { key = orderRef.current[idx]; fromLine = true }
    else if (bankRef.current?.contains(group)) key = bank[idx]?.key
    if (key === undefined) return
    const r = tile.getBoundingClientRect()
    drag.current = {
      key, fromLine, pointerId: e.pointerId, pointerType: e.pointerType, x0: e.clientX, y0: e.clientY,
      // A finger would hide the tile (and the caret under it): under touch the copy floats just above the finger.
      offX: e.clientX - r.left, offY: e.pointerType === 'touch' ? r.height + 12 : e.clientY - r.top, tile, active: false, float: null, gap: null,
    }
    window.addEventListener('pointermove', on.move, { passive: false })
    window.addEventListener('pointerup', on.up)
    window.addEventListener('pointercancel', on.cancel)
    window.addEventListener('keydown', on.esc, true)
    window.addEventListener('blur', on.cancel)
  }
  const onClickCapture = (e: ReactMouseEvent) => {
    if (!suppressClick.current) return
    suppressClick.current = false
    e.preventDefault()
    e.stopPropagation()
  }

  // ---- keyboard moves (the dragging alternative for keyboard and screen-reader users) -------------------------------
  const onLineKeyDown = (e: ReactKeyboardEvent) => {
    if (!e.altKey || e.ctrlKey || e.metaKey || locked()) return
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    const tile = (e.target as Element).closest<HTMLElement>('button.st-tile')
    if (!tile?.parentElement) return
    const o = orderRef.current
    const from = tilesOf(tile.parentElement).indexOf(tile)
    const key = o[from]
    if (key === undefined) return
    e.preventDefault() // Alt+Left is also the browser's Back
    const gap = e.key === 'ArrowLeft' ? from - 1 : e.key === 'ArrowRight' ? from + 2 : e.key === 'Home' ? 0 : o.length
    const next = moveKey(o, key, Math.max(0, gap))
    const at = next.indexOf(key) + 1
    const h = wordOf(key)
    if (next.join() === o.join()) {
      setSaid(at === 1 ? tr(`${h} is already first.`, `「${h}」已經在最前面。`) : tr(`${h} is already last.`, `「${h}」已經在最後面。`))
      return
    }
    focusAfter.current = key
    setOrder(next)
    setSaid(tr(`Moved ${h} to place ${at} of ${next.length}.`, `已將「${h}」移到第 ${at} 個位置，共 ${next.length} 個。`))
  }
  useLayoutEffect(() => {
    const tiles = lineTiles()
    // TileButton takes no extra props; after grading the hint is gone (and the tiles are disabled).
    for (const t of tiles) if (graded) t.removeAttribute('aria-describedby'); else t.setAttribute('aria-describedby', hintId)
    const key = focusAfter.current
    focusAfter.current = null
    if (key !== null) tiles[order.indexOf(key)]?.focus()
  }, [order, hintId, graded])

  // FLIP: after a drag changed the line (the gap opened, moved or closed; the drop), its tiles slide from where they were
  // (flipFrom) to their new places, and a dropped or tapped tile glides into its slot (from the floating copy, or from where
  // it was tapped). Keyboard moves (Alt+arrows) snap.
  useLayoutEffect(() => {
    const first = flipFrom.current, s = settle.current
    flipFrom.current = null
    settle.current = null
    if (!first && !s) return
    const els = new Map<string, HTMLElement>()
    lineTiles().forEach((el, i) => { if (order[i] !== undefined && el.offsetParent) els.set(order[i], el) })
    const slideTo = (el: HTMLElement, was: DOMRect, lift: boolean) => {
      el.style.transition = 'none'
      el.style.transform = ''
      const now = el.getBoundingClientRect()
      const dx = was.left - now.left, dy = was.top - now.top
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) slideFrom(el, dx, dy, lift)
      else el.style.transition = ''
    }
    if (first) for (const [key, el] of els) { const was = first.get(key); if (was && key !== s?.key) slideTo(el, was, false) }
    if (s) {
      const bankGroup = bankRef.current?.querySelector('.st-tiles')
      const el = s.to === 'line' ? els.get(s.key) : bankGroup ? tilesOf(bankGroup)[Number(s.key)] : undefined
      if (el) slideTo(el, s.from, true)
    }
  }, [order, preview])

  const bySeg = (keys: string[]): Seg[] => keys.map((k) => bank[Number(k)].seg)
  const check = () => {
    if (graded || order.length === 0) return
    if (tried && sameArrangement(bySeg(order), tried)) { setRefused(order); return }
    onAnswer({ placed: bySeg(order) }, { ms: elapsed(), hintsUsed: hint.hintsUsed })
  }
  const { inline, check: stableCheck } = useCheckable(setCheckable, order.length > 0 && !graded, check)

  const wrong = graded && !feedback.correct
  const statuses = useMemo(
    () => (wrong ? tileFeedback(order.map((k) => bank[Number(k)].seg), step.answer) : null),
    [wrong, order, bank, step.answer],
  )
  const missing = wrong ? missingTiles(order.map((k) => bank[Number(k)].seg), step.answer) : 0
  // Punctuation is part of the answer and is marked like a word, except in a question saved before that (no punctuation
  // in its answer), where punctuation tiles are not graded and get no status.
  const punctGraded = gradesPunctuation(step.answer)
  const answerTiles: Tile[] = order.map((k, i) => {
    const seg = bank[Number(k)].seg
    return { key: k, seg, status: isPunctTile(seg) && !punctGraded ? undefined : statuses?.[i] }
  })
  const missingKeys = useMemo(() => (wrong ? missingBankKeys(bank, order, step.answer) : new Set<string>()), [wrong, bank, order, step.answer])
  const bankTiles: Tile[] = bank.map((t) => ({ ...t, used: order.includes(t.key), missing: missingKeys.has(t.key) }))
  const reading = showReading(step, graded)
  const state = graded ? (feedback.correct ? 'right' : 'wrong') : undefined

  return (
    <div className="st st-wo" ref={root} onPointerDown={graded ? undefined : onPointerDown} onClickCapture={onClickCapture}>
      <Prompt focusRef={focusRef}>
        {audioPrompt
          ? tr('Listen, then tap the words in the order you heard them', '聽完後，依照聽到的順序點選詞語')
          : tr('Tap the Chinese words in order to build this sentence', '依順序點選中文詞語，組成這個句子')}
      </Prompt>
      {audioPrompt ? (
        <>
          <ClipControls clip={clip} />
          <TextHint hint={hint}><Mixed text={answerText} /></TextHint>
        </>
      ) : (
        <p className="st-english"><Mixed text={'english' in step.prompt ? step.prompt.english : ''} /></p>
      )}
      <div className={`st-answer-row ${state ? `st-${state}` : ''}`} ref={lineRef} onKeyDown={graded ? undefined : onLineKeyDown}>
        <TileBank
          tiles={answerTiles}
          onTap={tapUnplace}
          disabled={graded}
          label={tr(`Your answer: ${answerTiles.map((t) => t.seg.h).join(' ') || 'empty'}`, `你的答案：${answerTiles.map((t) => t.seg.h).join(' ') || '空白'}`)}
          state={state}
          showReading={reading}
          live
          empty={<span className="st-empty-hint">{tr('Tap or drag the words below', '點選或拖曳下面的詞語')}</span>}
          away={preview?.fromLine ? preview.key : null}
          gap={preview && preview.gap !== null ? { at: gapSlot(order, preview.key, preview.gap), width: preview.w, height: preview.h } : null}
        />
      </div>
      {!graded && (
        <p className="sr-only" id={hintId}>
          {tr('To move a word in your answer, press Alt with the left or right arrow key.', '要移動答案中的詞語，請按住 Alt 鍵再按左或右方向鍵。')}
        </p>
      )}
      <span className="sr-only" role="status" data-testid="wo-status">{said}</span>
      {statuses && (
        <div className="st-legend" data-testid="tile-legend">
          <span><b className="st-t-right" aria-hidden="true">✓</b> {tr('right place', '位置正確')}</span>
          <span><b className="st-t-misplaced" aria-hidden="true">↔</b> {tr('wrong place', '位置不對')}</span>
          <span><b className="st-t-absent" aria-hidden="true">✗</b> {tr('not in sentence', '句子裡沒有')}</span>
          {missingKeys.size > 0 && <span data-testid="tile-legend-missing"><b className="st-t-missing" aria-hidden="true">+</b> {MISSING_LABEL}</span>}
        </div>
      )}
      {missing > 0 && <p className="st-missing" role="status">{tr(`${missing} block${missing === 1 ? '' : 's'} missing.`, `少了 ${missing} 個詞塊。`)}</p>}
      {graded && feedback.nearMiss && <p className="st-near-miss" role="status">{tr('Right words, wrong order.', '詞語都對，順序不對。')}</p>}
      {graded && feedback.punctOnly && <p className="st-near-miss" role="status">{tr('Right words. Check the punctuation.', '詞語都對，請檢查標點符號。')}</p>}
      <div className="st-wo-bank" ref={bankRef}>
        <TileBank tiles={bankTiles} onTap={tapPlace} disabled={graded} label={tr('Word bank', '詞語庫')} showReading={reading} />
      </div>
      <p className="st-wo-repeat" role="status" aria-live="polite" data-testid="wo-repeat">
        {repeat ? tr('You already tried this answer. Move some words first.', '這個答案已經試過了，先調整一下詞的位置吧。') : ''}
      </p>
      {inline && !graded && (
        <button type="button" className="primary st-check" disabled={order.length === 0} onClick={stableCheck}>{tr('Check', '檢查')}</button>
      )}
    </div>
  )
}
