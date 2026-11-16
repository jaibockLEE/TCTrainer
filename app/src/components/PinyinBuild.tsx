import { useCallback, useState } from 'react'
import type { Tone } from '../lib/pinyin'
import { composeBuilt, emptyLine, gradePinyinBuild, LINE_HINT_TEXT, lineStep, readingsOf, syllablesOf, toneSyllable, type Built, type LineState, type SlotState } from '../lib/pinyinPick'
import { useSettings } from '../lib/settings'
import { Reading } from './Reading'
import { L, tr } from '../lib/i18n'
import { PINYIN_PICK_ZH } from '../lib/l10n/study'
import './PinyinBuild.css'

/** The tone drawn as its contour (flat, rising, dipping, falling) or, for the neutral tone, a dot: the main label of a tone button. */
function ToneShape({ tone }: { tone: Tone }) {
  return (
    <svg className="pb-shape" viewBox="0 0 24 24" width="30" height="30" aria-hidden="true" focusable="false">
      {tone === 5
        ? <circle cx="12" cy="12" r="3.2" fill="currentColor" />
        : <path d={SHAPES[tone]} fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  )
}
const SHAPES: Record<1 | 2 | 3 | 4, string> = { 1: 'M4 8 H20', 2: 'M4 18 L20 6', 3: 'M4 7 L11 18 L20 6', 4: 'M4 6 L20 18' }

const TONES: Tone[] = [1, 2, 3, 4, 5]
const SLOT_MARK: Record<SlotState, string> = { right: '✓', tone: '≈', sound: '✗' }
const SLOT_TEXT: Record<SlotState, string> = L(
  { right: 'right sound and tone', tone: 'right sound, wrong tone', sound: 'different sound' },
  { right: '音和聲調都對', tone: '音對，聲調不對', sound: '音不一樣' },
)

export interface PinyinBuildProps {
  /** The bank of toneless syllable tiles (the word's own syllables plus distractors; a repeated syllable appears repeatedly). */
  tiles: readonly string[]
  /** The answer with tone marks (a "hàn / hé" answer accepts either reading; its first one sets the line's length). */
  answer: string
  /** True once the answer has been judged: input locks and the slots show how each one did. */
  graded: boolean
  /** Called once, when the learner presses Check answer: the syllables on the line with their tones. */
  onSubmit: (built: Built[]) => void
}

/**
 * Multiple choice where the answer is pinyin, built like the sentence builder. An answer line has one slot per syllable of
 * the word; below it a bank of toneless syllable tiles; below that ONE shared row of tone buttons 1-5 (5 = neutral).
 *
 * Behaviour (one rule): tap a tile to select it (one at a time; tap again to deselect), then tap a tone: the toned syllable
 * goes into the next free slot and the tile is used up. A tone tapped with no tile selected is ignored with the hint "Pick
 * the sound first, then its tone", and so is one when the line is full. Undo removes the last syllable and returns its
 * tile; tapping a placed syllable removes it and every syllable after it. "Check answer" is enabled only when every slot
 * is filled and the learner presses it; nothing is submitted by itself. Right only when every slot is right in sound AND tone.
 *
 * No custom keyboard handling on purpose (owner's choice): every control is a real button, so Tab reaches it and the
 * browser's own Enter/Space activates it. No number keys, Backspace or arrow shortcuts here.
 */
export function PinyinBuild({ tiles, answer, graded, onSubmit }: PinyinBuildProps) {
  const { toneColors } = useSettings()
  const n = syllablesOf(readingsOf(answer)[0] ?? '').length
  const [line, setLine] = useState<LineState>(emptyLine)
  const { slots, sel } = line
  const [committed, setCommitted] = useState<Built[] | null>(null)
  const [hint, setHint] = useState('')
  const [live, setLive] = useState('')
  const locked = graded || committed !== null
  const full = slots.length === n
  const built: Built[] = committed ?? slots.map((s) => ({ s: tiles[s.tile], tone: s.tone }))
  // Marks and the answer only once the host has judged it: a line held for "So close!" stays unmarked (nothing given away).
  const result = graded ? gradePinyinBuild(answer, built) : null
  const used = new Set(slots.map((s) => s.tile))

  const say = (text: string) => { setLive(text) }

  const place = useCallback((tone: Tone) => {
    if (locked) return
    const r = lineStep(line, { type: 'tone', tone }, n)
    if (r.hint) { const h = tr(LINE_HINT_TEXT[r.hint], PINYIN_PICK_ZH.hint[r.hint]); setHint(h); say(h); return }
    setLine(r.state)
    setHint('')
    say(tr(`Placed ${toneSyllable(tiles[line.sel!], tone)} in slot ${slots.length + 1} of ${n}`, `把 ${toneSyllable(tiles[line.sel!], tone)} 放在第 ${slots.length + 1} 格（共 ${n} 格）`))
  }, [locked, line, slots.length, tiles, n])

  const undo = useCallback(() => {
    if (locked || !slots.length) return
    const last = slots[slots.length - 1]
    setLine(lineStep(line, { type: 'undo' }, n).state)
    setHint('')
    say(tr(`Removed ${toneSyllable(tiles[last.tile], last.tone)} from slot ${slots.length} of ${n}`, `從第 ${slots.length} 格拿掉 ${toneSyllable(tiles[last.tile], last.tone)}（共 ${n} 格）`))
  }, [locked, line, slots, tiles, n])

  const removeFrom = (i: number) => {
    if (locked) return
    const gone = slots.slice(i).map((s) => toneSyllable(tiles[s.tile], s.tone))
    setLine(lineStep(line, { type: 'removeFrom', index: i }, n).state)
    setHint('')
    say(tr(`Removed ${gone.join(' ')}`, `拿掉 ${gone.join(' ')}`))
  }

  const check = useCallback(() => {
    if (locked || !full) return
    const b = slots.map((s) => ({ s: tiles[s.tile], tone: s.tone }))
    setCommitted(b)
    onSubmit(b)
  }, [locked, full, slots, tiles, onSubmit])

  const slotCells = Array.from({ length: n }, (_, i) => {
    const s = locked ? built[i] : slots[i] ? { s: tiles[slots[i].tile], tone: slots[i].tone } : null
    return s ? { text: toneSyllable(s.s, s.tone), tone: (s.tone >= 1 && s.tone <= 5 ? s.tone : 5) as Tone, state: result?.slots[i] } : null
  })
  const states = result ? new Set(result.slots) : null
  return (
    <div className={`pb ${toneColors ? 'toned' : ''}`}>
      <p className="pb-hint">{hint || tr('Pick the sound, then its tone', '先選音，再選聲調')}</p>
      <div className="pb-line" role="group" aria-label={tr('Your answer', '你的答案')} data-pb-line="line">
        {slotCells.map((c, i) => c === null
          ? <span key={i} className="pb-slot pb-empty" role="img" aria-label={tr(`Slot ${i + 1} of ${n}, empty`, `第 ${i + 1} 格（共 ${n} 格），空的`)} />
          : (
            <button
              key={i}
              type="button"
              className={`pb-slot pb-filled tone-${c.tone}${c.state ? ` pb-s-${c.state}` : ''}`}
              disabled={locked}
              aria-label={c.state
                ? tr(`${c.text}, ${SLOT_TEXT[c.state]}`, `${c.text}，${SLOT_TEXT[c.state]}`)
                : tr(`${c.text}, slot ${i + 1} of ${n}. Remove it and the ones after it`, `${c.text}，第 ${i + 1} 格（共 ${n} 格）。拿掉它和後面的音節`)}
              data-slot-state={c.state}
              onClick={() => removeFrom(i)}
            >
              <span className="pb-slot-text" lang="zh-Latn-pinyin">{c.text}</span>
              {c.state && <span className="pb-slot-mark" aria-hidden="true">{SLOT_MARK[c.state]}</span>}
            </button>
          ))}
      </div>
      <div className="pb-bank" role="group" aria-label={tr('Syllables', '音節')} data-pb-line="bank">
        {tiles.map((t, i) => used.has(i)
          ? <span key={i} className="pb-tile pb-ghost" aria-hidden="true">{t}</span>
          : (
            <button key={i} type="button" className={`pb-tile${sel === i ? ' pb-selected' : ''}`} aria-pressed={sel === i} aria-label={tr(`syllable ${t}`, `音節 ${t}`)} disabled={locked} onClick={() => { setLine(lineStep(line, { type: 'select', tile: i }, n).state); setHint('') }}>
              <span lang="zh-Latn-pinyin">{t}</span>
            </button>
          ))}
      </div>
      <div className="pb-tones" role="group" aria-label={tr('Tones', '聲調')} data-pb-line="tones">
        {TONES.map((t) => (
          <button key={t} type="button" className={`pb-tone tone-${t}`} data-tone={t} disabled={locked} aria-label={t === 5 ? tr('neutral tone', '輕聲') : tr(`tone ${t}`, `第 ${t} 聲`)} onClick={() => place(t)}>
            {t !== 5 && <span className="pb-n" aria-hidden="true">{t}</span>}
            <ToneShape tone={t} />
          </button>
        ))}
      </div>
      {!locked && (
        <div className="pb-actions" data-pb-line="actions">
          <button type="button" className="secondary pb-undo" aria-label={tr('Undo last syllable', '復原最後一個音節')} disabled={!slots.length} onClick={undo}>
            <span aria-hidden="true">⌫</span> {tr('Undo', '復原')}
          </button>
          <button type="button" className="primary pb-check" data-pb-check disabled={!full} onClick={check}>{tr('Check answer', '檢查答案')}</button>
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">{live}</p>
      {locked && result && (
        <>
          <p className="pb-legend">
            {[...(states ?? [])].map((s) => <span key={s} className={`pb-leg pb-s-${s}`}><span aria-hidden="true">{SLOT_MARK[s]}</span> {SLOT_TEXT[s]}</span>)}
          </p>
          <p className="pb-answer">{tr('Answer:', '答案：')} <Reading pinyin={result.correct ? composeBuilt(built) : answer} /></p>
        </>
      )}
    </div>
  )
}
