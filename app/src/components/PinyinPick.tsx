import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { composePinyin, gradePinyinPick, readingsOf, syllablesOf, TONE_MARK } from '../lib/pinyinPick'
import type { Tone } from '../lib/pinyin'
import { getSettings, useSettings } from '../lib/settings'
import { Reading } from './Reading'
import './PinyinPick.css'

const TONES: Tone[] = [1, 2, 3, 4, 5]

export interface PinyinPickProps {
  /** Toneless options ("ma", "ni hao"), one of them the answer's sound. */
  options: readonly string[]
  /** The answer with tone marks (a "hàn / hé" answer accepts either reading). Shown after grading. */
  answer: string
  /** True once the answer has been judged: input locks and right/wrong show. */
  graded: boolean
  /** Called once, when the learner commits: the option and one tone per syllable. */
  onPick: (option: number, tones: Tone[]) => void
}

/**
 * Multiple choice where the answer is pinyin, answered in two taps: "Pick the sound, then its tone".
 *
 * The options are different pinyin without tone marks (plain buttons, one selected at a time). BELOW them is ONE
 * shared set of tone buttons, 1-5 (5 = neutral), one row per syllable of the selected option, each row labelled with
 * its syllable. Behaviour (one rule): the tone buttons stay disabled until an option is selected; changing the
 * selected option clears the tones chosen so far. A one-syllable option is answered by one tap on a tone button; a
 * longer one by a tone on every row and then its Check button. The answer is right only when the sound AND every
 * tone are right.
 *
 * Keys: arrows move between the options and the tone buttons (left/right along a row, up/down between rows);
 * 1-5 pick the tone of the focused row, or of the first syllable still without one (the "Number keys answer
 * questions" setting turns them off).
 */
export function PinyinPick({ options, answer, graded, onPick }: PinyinPickProps) {
  const { toneColors } = useSettings()
  const [sel, setSel] = useState<number | null>(null)
  const [tones, setTones] = useState<(Tone | null)[]>([])
  const [committed, setCommitted] = useState<{ option: number; tones: Tone[] } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const locked = graded || committed !== null
  const syls = sel === null ? [] : syllablesOf(options[sel])
  // The option that is the answer's sound, for showing the right one afterwards.
  const rightIndex = options.findIndex((o) => gradePinyinPick(answer, o, []).fault === 'tone')
  const accepted = readingsOf(answer).map((r) => syllablesOf(r))

  const focusAt = useCallback((selector: string) => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(selector)?.focus()), [])

  const select = useCallback((i: number) => {
    if (locked || i === sel) return
    setSel(i)
    setTones(syllablesOf(options[i]).map(() => null))
  }, [locked, sel, options])

  const choose = useCallback((row: number, tone: Tone, viaKey = false) => {
    if (locked || sel === null) return
    const next = tones.map((t, j) => (j === row ? tone : t))
    setTones(next)
    if (next.every((t) => t !== null)) {
      if (next.length === 1) {
        setCommitted({ option: sel, tones: next as Tone[] })
        onPick(sel, next as Tone[])
      } else if (viaKey) focusAt('[data-pp-check]')
    } else if (viaKey) {
      const nextRow = next.findIndex((t) => t === null)
      focusAt(`[data-pp-row="${nextRow}"] button[data-tone]`)
    }
  }, [locked, sel, tones, onPick, focusAt])

  const check = useCallback(() => {
    if (locked || sel === null || tones.some((t) => t === null)) return
    setCommitted({ option: sel, tones: tones as Tone[] })
    onPick(sel, tones as Tone[])
  }, [locked, sel, tones, onPick])

  // Number keys 1-5: the focused tone row, else the first syllable without a tone.
  useEffect(() => {
    if (locked) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !getSettings().digitShortcuts) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (!/^[1-5]$/.test(e.key) || sel === null) return
      const at = document.activeElement
      const focusedRow = at instanceof HTMLElement ? at.closest<HTMLElement>('[data-pp-row]') : null
      const row = focusedRow && root.current?.contains(focusedRow) ? Number(focusedRow.dataset.ppRow) : tones.findIndex((t) => t === null)
      if (row < 0) return
      e.preventDefault()
      choose(row, Number(e.key) as Tone, true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [locked, sel, tones, choose])

  // Arrow keys move focus: left/right along the options or one tone row, up/down between the option list and the rows.
  const onArrow = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) || e.ctrlKey || e.metaKey || e.altKey) return
    const from = e.target instanceof HTMLButtonElement ? e.target : null
    if (!from || !root.current) return
    const lines = [...root.current.querySelectorAll<HTMLElement>('[data-pp-line]')]
    const line = from.closest<HTMLElement>('[data-pp-line]')
    const li = line ? lines.indexOf(line) : -1
    if (li < 0) return
    e.preventDefault()
    const cells = [...line!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const ci = cells.indexOf(from)
    if (e.key === 'ArrowLeft') cells[Math.max(0, ci - 1)]?.focus()
    else if (e.key === 'ArrowRight') cells[Math.min(cells.length - 1, ci + 1)]?.focus()
    else {
      const target = lines[li + (e.key === 'ArrowUp' ? -1 : 1)]
      const there = target ? [...target.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')] : []
      there[Math.min(ci, there.length - 1)]?.focus()
    }
  }

  const rows = sel === null ? [null] : syls
  const picked = committed?.option ?? null
  const rightPicked = picked !== null && picked === rightIndex && gradePinyinPick(answer, options[picked], committed?.tones ?? []).correct
  return (
    <div ref={root} className={`pp ${toneColors ? 'toned' : ''}`} onKeyDown={onArrow}>
      <p className="pp-hint">Pick the sound, then its tone</p>
      <div className="pp-options" role="group" aria-label="Sounds" data-pp-line="options">
        {options.map((o, i) => {
          const state = !graded ? (sel === i ? 'selected' : 'idle')
            : i === rightIndex ? (rightPicked ? 'right' : 'reveal')
            : picked === i ? 'wrong' : 'faded'
          return (
            <button key={o} type="button" className={`pp-opt pp-${state}`} aria-pressed={sel === i} disabled={locked} onClick={() => select(i)}>
              <span className="pp-radio" aria-hidden="true">{sel === i ? '●' : '○'}</span>
              <span className="pp-base" lang="zh-Latn-pinyin">{o}</span>
              {graded && state === 'right' && <span className="pp-mark" role="img" aria-label="correct">✓</span>}
              {graded && picked === i && state !== 'right' && <span className="pp-mark" role="img" aria-label="incorrect">✗</span>}
              {graded && state === 'reveal' && picked !== i && <span className="pp-mark" role="img" aria-label="right sound">✓</span>}
            </button>
          )
        })}
      </div>
      <p className="sr-only" role="status">
        {sel !== null && !locked ? `${options[sel]} selected. Choose ${syls.length > 1 ? 'a tone for each syllable' : 'its tone'}.` : ''}
      </p>
      <div className="pp-rows" role="group" aria-label="Tones">
        {rows.map((s, ri) => (
          <div key={`${sel}-${ri}`} className="pp-row" role="group" aria-label={s ? `Tone for ${s.plain}` : 'Tone'} data-pp-row={ri} data-pp-line={`row${ri}`}>
            <span className="pp-syl">{s ? (syls.length > 1 ? s.plain : `Tone of ${s.plain}`) : 'Tone'}</span>
            <div className="pp-tones">
              {TONES.map((t) => {
                const chosen = s !== null && tones[ri] === t
                // After grading the picked sound shows its chosen tones; when that sound was the answer's, its right tone is marked.
                const isAnswerTone = graded && sel === rightIndex && accepted.some((r) => r.map((x) => x.base).join(' ') === syls.map((x) => x.base).join(' ') && r[ri]?.tone === t)
                const tState = graded && chosen ? (isAnswerTone ? 'right' : 'wrong') : graded && isAnswerTone ? 'right' : chosen ? 'on' : ''
                return (
                  <button
                    key={t}
                    type="button"
                    className={`pp-tone tone-${t} ${tState ? `pp-t-${tState}` : ''}`}
                    data-tone={t}
                    disabled={locked || s === null}
                    aria-pressed={chosen}
                    aria-label={s ? `${s.plain}, tone ${t}` : `tone ${t}`}
                    onClick={() => choose(ri, t)}
                  >
                    <span className="pp-n">{t}</span>
                    <span className="pp-glyph" aria-hidden="true">{TONE_MARK[t]}</span>
                  </button>
                )
              })}
            </div>
          </div>
        ))}
        {syls.length > 1 && !locked && (
          <button type="button" className="primary pp-check" data-pp-check disabled={tones.some((t) => t === null)} aria-label={`Check ${options[sel!]}`} onClick={check}>
            Check
          </button>
        )}
      </div>
      {graded && <p className="pp-answer">Answer: <Reading pinyin={rightPicked && picked !== null ? composePinyin(options[picked], committed?.tones ?? []) : answer} /></p>}
    </div>
  )
}
