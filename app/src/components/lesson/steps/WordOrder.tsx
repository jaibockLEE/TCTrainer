// word-order: build the sentence in the answer line from the word bank. Response: { placed: Seg[] } in line order, so
// grading (and "So close!") only ever sees the final order. Exposes Check via setCheckable (or an inline button).
//
// Ways to build the line (all end in the same `order` state):
//   - Tap (the accessible baseline, unchanged): tap a bank tile to add it at the END of the line; tap a placed tile to
//     return it to the bank; Backspace removes the last placed tile. Taps alone can build any order (2.5.7 single-pointer).
//   - Drag (pointer events: mouse, pen, touch): press a tile and move more than a few px (lib/lesson/tileMove.ts
//     DRAG_THRESHOLD; less is still a tap). A floating copy follows the pointer (above a finger), the tile's own slot stays as a dashed
//     placeholder (nothing reflows), and a caret in the answer line marks the gap it will land in. Drop:
//       bank tile over the line   -> inserted at that gap (start, between two words or end);
//       placed tile over the line -> moved to that gap;
//       placed tile anywhere else -> back to the bank;  bank tile elsewhere -> nothing.
//     Escape or a cancelled pointer aborts. Tiles have touch-action: none, so a finger drag does not scroll the page.
//   - Keyboard: on a focused placed tile, Alt+Left / Alt+Right moves it one place, Alt+Home / Alt+End to the start / end.
//     Focus stays on the moved tile. Every move, drag insert and drag removal is announced in a polite status region.
// The drag runs imperatively (refs + window listeners), so a pointer move does not re-render the step.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { tr } from '../../../lib/i18n'
import { gradesPunctuation } from '../../../lib/lesson/grade'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { caretBox, gapAt, insertKey, isOver, moveKey, passedThreshold, removeKey, type Box, type Gap } from '../../../lib/lesson/tileMove'
import type { Seg } from '../../../lib/lesson/types'
import { isPunctTile, missingBankKeys, missingTiles, MISSING_LABEL, tileFeedback } from '../../../lib/lesson/tiles'
import { showReading } from './reading'
import {
  ClipControls, Mixed, Prompt, TextHint, TileBank, useCheckable, useClip, useStopwatch, usePromptFocus,
  useTextHint, type StepProps, type Tile,
} from './common'

type Step = Extract<ExerciseStep, { type: 'word-order' }>

/** Slack (px) around the answer line that still counts as dropping on it. */
const LINE_SLACK = 14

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
  gap: Gap | null
}

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height })

export function WordOrder({ step, player, onAnswer, feedback, setCheckable, autoPlay = true }: StepProps<Step>) {
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  const graded = feedback !== null
  const bank = useMemo<Tile[]>(() => step.bank.map((seg, i) => ({ key: String(i), seg })), [step.bank])
  const [order, setOrder] = useState<string[]>([]) // bank keys in placed order
  const [said, setSaid] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const lineRef = useRef<HTMLDivElement>(null)
  const bankRef = useRef<HTMLDivElement>(null)
  const caretRef = useRef<HTMLSpanElement>(null)
  const drag = useRef<Drag | null>(null)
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

  useEffect(() => {
    if (graded) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Backspace' || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      // Held for "So close!" (the host made the question inert): the answer stays as it was until Try again.
      if (root.current?.closest('[inert]')) return
      e.preventDefault()
      setOrder((o) => o.slice(0, -1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [graded])

  // ---- drag and drop ---------------------------------------------------------------------------------------------
  const lineTiles = (): HTMLElement[] => [...(lineRef.current?.querySelectorAll<HTMLElement>('.st-tiles > .st-tile') ?? [])]

  const hideCaret = () => { if (caretRef.current) caretRef.current.hidden = true }
  const showCaret = (gap: Gap) => {
    const line = lineRef.current, caret = caretRef.current
    if (!line || !caret) return
    const tiles = lineTiles()
    const space = parseFloat(getComputedStyle(line.querySelector('.st-tiles') ?? line).columnGap) || 8
    const pad = parseFloat(getComputedStyle(line).paddingLeft) || 8
    const c = caretBox(tiles.map((t) => toBox(t.getBoundingClientRect())), gap, toBox(line.getBoundingClientRect()), space, pad)
    // The line's border is outside its padding box, which absolute children are placed in.
    const left = c.left - line.clientLeft, top = c.top - line.clientTop
    caret.style.transform = `translate(${left}px, ${top}px)`
    caret.style.height = `${c.height}px`
    caret.hidden = false
  }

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
    if (caretRef.current) caretRef.current.hidden = true
    window.removeEventListener('pointermove', on.move)
    window.removeEventListener('pointerup', on.up)
    window.removeEventListener('pointercancel', on.cancel)
    window.removeEventListener('keydown', on.esc, true)
    window.removeEventListener('blur', on.cancel)
  }, [on])

  const commit = (d: Drag) => {
    const o = orderRef.current
    const h = wordOf(d.key)
    let next: string[] | null = null
    if (d.gap) next = d.fromLine ? moveKey(o, d.key, d.gap.index) : insertKey(o, d.key, d.gap.index)
    else if (d.fromLine) next = removeKey(o, d.key)
    if (!next || next.join() === o.join()) return
    setOrder(next)
    const at = next.indexOf(d.key) + 1
    if (!d.gap) setSaid(tr(`Removed ${h}.`, `已移除「${h}」。`))
    else if (d.fromLine) setSaid(tr(`Moved ${h} to place ${at} of ${next.length}.`, `已將「${h}」移到第 ${at} 個位置，共 ${next.length} 個。`))
    else setSaid(tr(`Added ${h} at place ${at} of ${next.length}.`, `已將「${h}」放在第 ${at} 個位置，共 ${next.length} 個。`))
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
      d.tile.classList.add('st-wo-lifted')
      host.classList.add('st-wo-dragging')
    }
    e.preventDefault()
    const host = root.current, line = lineRef.current
    if (!host || !line || !d.float) return
    const hr = host.getBoundingClientRect()
    d.float.style.transform = `translate(${e.clientX - hr.left - d.offX}px, ${e.clientY - hr.top - d.offY}px)`
    if (isOver(toBox(line.getBoundingClientRect()), e.clientX, e.clientY, LINE_SLACK)) {
      d.gap = gapAt(lineTiles().map((t) => toBox(t.getBoundingClientRect())), e.clientX, e.clientY)
      showCaret(d.gap)
    } else {
      d.gap = null
      hideCaret()
    }
    d.float.classList.toggle('st-wo-float-out', d.fromLine && !d.gap)
  }
  const onUp = (e: PointerEvent) => {
    const d = drag.current
    if (!d || e.pointerId !== d.pointerId) return
    if (d.active) {
      // The click that may follow this pointerup is part of the drag, not a tap.
      suppressClick.current = true
      setTimeout(() => { suppressClick.current = false }, 0)
      if (!locked()) commit(d)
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
    const idx = [...group.children].indexOf(tile)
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
    const from = [...tile.parentElement.children].indexOf(tile)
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

  const bySeg = (keys: string[]): Seg[] => keys.map((k) => bank[Number(k)].seg)
  const check = () => {
    if (graded || order.length === 0) return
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
          onTap={unplace}
          disabled={graded}
          label={tr(`Your answer: ${answerTiles.map((t) => t.seg.h).join(' ') || 'empty'}`, `你的答案：${answerTiles.map((t) => t.seg.h).join(' ') || '空白'}`)}
          state={state}
          showReading={reading}
          live
          empty={<span className="st-empty-hint">{tr('Tap or drag the words below', '點選或拖曳下面的詞語')}</span>}
        />
        <span className="st-wo-caret" ref={caretRef} hidden aria-hidden="true" data-testid="wo-caret" />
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
        <TileBank tiles={bankTiles} onTap={place} disabled={graded} label={tr('Word bank', '詞語庫')} showReading={reading} />
      </div>
      {inline && !graded && (
        <button type="button" className="primary st-check" disabled={order.length === 0} onClick={stableCheck}>{tr('Check', '檢查')}</button>
      )}
    </div>
  )
}
