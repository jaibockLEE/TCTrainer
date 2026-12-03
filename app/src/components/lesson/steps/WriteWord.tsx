// write-word: write a whole word step.reps times (5; 3 for words over 6 characters) over guide outlines (the outline is
// never hidden). Each rep writes the word's characters in order, one square each, a repeated character at each of its
// positions (謝謝: 謝, then 謝 again); then the next rep starts with the first character again. The word row shows the
// whole word; a character without stroke data is a box already filled in, with a short note (lib/lesson/writePos.ts).
// Nothing animates on its own: the stroke-order demo plays only when the learner taps "Show me" (owner's choice). Reps 2-3
// give a hint after 2 misses; reps 4-5 give less help. A character write is finished when Hanzi Writer's quiz completes; it
// reports { mistakes, assisted } upward (the runner counts reps and decides what comes next). "Show me" and "Show next
// stroke" mark the rep assisted, except "Show me" in rep 1: watching the stroke order once before the first trace is what
// rep 1 always included (it used to play by itself), so it is not counted as help. No hearts, never right/wrong; may be skipped.
import type HanziWriter from 'hanzi-writer'
import { useCallback, useEffect, useRef, useState } from 'react'
import { playWord, stopAudio } from '../../../lib/audio'
import { SPEAK_AFTER_SFX_MS } from '../../../lib/lesson/answerAudio'
import type { WriteCharResult } from '../../../lib/lesson/runner'
import type { WriteStep } from '../../../lib/lesson/steps'
import { getSettings, useSettings } from '../../../lib/settings'
import { repMistakes } from '../../../lib/lesson/writeScore'
import { writeSlots } from '../../../lib/lesson/writePos'
import { WORDS_BY_ID } from '../../../lib/vocab'
import { Reading } from '../../Reading'
import { createWriter, css, loadStrokes, mixHex, writerSize } from '../../exercises/hanziWriter'
import { strokeLeniency } from '../../../lib/strokeAllowance'
import { PlayButton, Prompt, usePromptFocus } from './common'
import { LESSON_WRITE as T } from '../../../lib/l10n/lesson'
import { tr } from '../../../lib/i18n'
import './write.css'

/** Pause after a finished character so the learner sees it whole before the next square starts. */
const REP_PAUSE_MS = 650
/** Boxes this small (or touch screens) are graded a little more leniently. */
const SMALL_BOX = 320

export interface WriteWordProps {
  step: WriteStep
  /** The rep being written, 1-based (the saved rep after a resume). */
  rep: number
  /** The character of the word being written in this rep, 0-based (the saved one after a resume). */
  ci: number
  /** All reps are done: the square stays as written and the controls are off. */
  finished: boolean
  /** Host permission to auto-play audio on mount (default true). */
  autoPlay?: boolean
  /** Offer "Skip the rest of the writing" (a word was skipped and more follow). */
  canSkipRest: boolean
  /** `strokes`: the character's stroke count (more strokes allow more mistakes when the reps are scored). */
  onRep: (mistakes: number, assisted: boolean, strokes?: number) => void
  onSkip: (rest: boolean) => void
}

const hintAfter = (rep: number) => (rep <= 3 ? 2 : 3)

interface Controls { showMe: () => void; nextStroke: () => void }

export function WriteWord({ step, rep, ci, finished, autoPlay = true, canSkipRest, onRep, onSkip }: WriteWordProps) {
  const { autoplay } = useSettings()
  const word = WORDS_BY_ID.get(step.wordId)
  const focusRef = usePromptFocus()
  const box = useRef<HTMLDivElement>(null)
  const ctl = useRef<Controls | null>(null)
  const n = step.chars.length
  const at = Math.min(Math.max(0, ci), Math.max(0, n - 1))
  const cur = step.chars[at] ?? ''
  // The whole word, box by box: written characters (positions in step.chars) and ones without stroke data, filled in.
  const slots = writeSlots(step)
  const slotAt = Math.max(0, slots.findIndex((s) => s.write === at))
  const given = slots.filter((s) => s.write === null).map((s) => s.char)
  const [loaded, setLoaded] = useState<{ char: string; strokes: number | 'missing' } | null>(null)
  const strokes = loaded && loaded.char === cur ? loaded.strokes : null
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [assisted, setAssisted] = useState(false)
  /** Key of the write whose quiz is running (cur|step|rep). The buttons and data-armed only go live once it matches: the first
   *  rep opens with a demo, and the render right after the stroke data loads must not look ready before the writer exists. */
  const [armed, setArmed] = useState('')
  // The position is part of the key: 謝謝 writes 謝 twice per rep, and each is its own write.
  const key = `${cur}|${at}|${step.id}|${rep}`
  const latest = useRef({ onRep, rep })
  useEffect(() => { latest.current = { onRep, rep } })

  useEffect(() => {
    let live = true
    loadStrokes(cur).then((d) => { if (live) setLoaded({ char: cur, strokes: d.strokes.length }) }, () => { if (live) setLoaded({ char: cur, strokes: 'missing' }) })
    return () => { live = false }
  }, [cur])

  // Audio prompt for the word on mount (the same rule as the other steps), stopped when the step goes.
  useEffect(() => {
    if (word && autoPlay && autoplay) playWord(word).catch(() => {})
    return () => stopAudio()
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // One Hanzi Writer per character write. Cleanup cancels the quiz and animation and empties the square: nothing leaks.
  useEffect(() => {
    const el = box.current
    if (!el || typeof strokes !== 'number') return
    const count = strokes
    const r = latest.current.rep
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    /** done: strokes finished; base/seg: mistakes of earlier quiz segments / of the running one. */
    const p = { done: 0, base: 0, seg: 0, assisted: false, closed: false }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAssisted(false); setBusy(false); setArmed(''); setStatus('')
    const size = writerSize(el)
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches
    const leniency = strokeLeniency(coarse, size, SMALL_BOX, count)
    el.replaceChildren()
    const w: HanziWriter = createWriter(el, cur, { size, outline: true, outlineColor: mixHex(css('--border'), css('--muted'), 0.5) })

    const complete = (mistakes: number) => {
      if (!live || p.closed) return
      p.closed = true
      setBusy(true); setArmed('')
      setStatus(T.allDone(count))
      timer = setTimeout(() => { if (live) latest.current.onRep(mistakes, p.assisted, count) }, REP_PAUSE_MS)
    }
    const startQuiz = (from: number) => {
      p.done = from
      p.seg = 0
      if (from >= count) { complete(p.base); return }
      setArmed(`${cur}|${at}|${step.id}|${r}`)
      w.quiz({
        leniency,
        showHintAfterMisses: hintAfter(r),
        highlightOnComplete: r <= 3,
        quizStartStrokeNum: from,
        onMistake: (d) => { p.seg = d.totalMistakes },
        onCorrectStroke: (d) => {
          p.seg = d.totalMistakes
          p.done = count - d.strokesRemaining
          if (live) setStatus(T.strokeCorrect(p.done, count))
        },
        onComplete: ({ totalMistakes }) => complete(p.base + totalMistakes),
      })
    }
    const afterDemo = () => {
      if (!live) return
      setBusy(false)
      w.hideCharacter()
      setStatus(T.traceNow)
      startQuiz(0)
    }
    ctl.current = {
      showMe: () => {
        if (p.closed) return
        // Rep 1's stroke-order demo is free (see the header); later reps count it as help.
        const help = r > 1
        if (help) p.assisted = true
        p.base += p.seg; p.seg = 0; p.done = 0
        if (help) setAssisted(true)
        setBusy(true); setArmed(''); setStatus(T.showing)
        w.cancelQuiz()
        w.animateCharacter({ onComplete: afterDemo })
      },
      nextStroke: () => {
        if (p.closed) return
        const k = p.done
        p.assisted = true; p.base += p.seg; p.seg = 0
        setAssisted(true); setBusy(true); setArmed('')
        w.cancelQuiz()
        w.animateStroke(k, {
          onComplete: () => {
            if (!live) return
            setBusy(false)
            setStatus(T.strokeShown(k + 1, count))
            startQuiz(k + 1)
          },
        })
      },
    }

    // The learner traces straight away; "Show me" plays the stroke order when they want it.
    if (r === 1) setStatus(T.traceFirst)
    startQuiz(0)

    const stopScroll = (e: TouchEvent) => { if (e.cancelable) e.preventDefault() }
    el.addEventListener('touchmove', stopScroll, { passive: false })
    return () => {
      live = false
      clearTimeout(timer)
      el.removeEventListener('touchmove', stopScroll)
      w.cancelQuiz()
      w.pauseAnimation()
      el.replaceChildren()
      ctl.current = null
    }
    // A new rep, position, character or stroke data rebuilds the writer; callbacks are read through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, at, step.id, strokes, rep])

  const showMe = useCallback(() => ctl.current?.showMe(), [])
  const nextStroke = useCallback(() => ctl.current?.nextStroke(), [])

  const total = step.reps
  const shown = finished ? total : rep
  const whole = slots.map((s) => s.char).join('')
  const where = slots.length > 1 ? T.where(slotAt + 1, slots.length) : ''
  const givenNote = given.length > 0 && (
    <p className="note small wr-given" data-given={given.join('')}>
      {tr(<>No stroke data for <span lang="zh-TW">{given.join(' ')}</span> yet, so it is filled in for you.</>, <>還沒有「<span lang="zh-TW">{given.join(' ')}</span>」的筆順資料，所以已經幫你填好了。</>)}
    </p>
  )
  const label = typeof strokes === 'number' ? T.area(cur, where, strokes) : T.areaPlain(cur)

  if (strokes === 'missing') {
    return (
      <div className="st wr">
        <Prompt focusRef={focusRef}>{T.write} <span lang="zh-TW" className="wr-char">{whole}</span></Prompt>
        <p className="note" role="status">
          {navigator.onLine
            ? tr(<>No stroke-order data for <span lang="zh-TW">{cur}</span>, so it can't be practiced here.</>, <>沒有「<span lang="zh-TW">{cur}</span>」的筆順資料，所以這裡不能練習。</>)
            : tr(<>Stroke data for <span lang="zh-TW">{cur}</span> isn't saved on this device. Save this book for offline use in Settings.</>, <>這台裝置沒有儲存「<span lang="zh-TW">{cur}</span>」的筆畫資料。請到「設定」把這本書存到裝置上供離線使用。</>)}
        </p>
        <button type="button" className="primary gl-continue wr-continue" onClick={() => onSkip(false)}>{T.continue}</button>
      </div>
    )
  }

  const off = busy || finished || strokes === null || armed !== key
  return (
    <div className="st wr">
      <Prompt focusRef={focusRef}>
        {T.write} <span lang="zh-TW" className="wr-char">{whole}</span>
        {' · '}{finished ? T.done : T.rep(shown, total)}
      </Prompt>
      <div className="wr-dots" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`wr-dot${i < (finished ? total : shown - 1) ? ' done' : ''}${!finished && i === shown - 1 ? ' now' : ''}`} />
        ))}
      </div>

      {slots.length > 1 && (
        <div className="wr-word" role="img" aria-label={finished ? T.written(whole) : T.charOf(slotAt + 1, slots.length)} data-ci={finished ? n : at}>
          {slots.map((s, i) => {
            const state = s.write === null ? 'given' : finished || s.write < at ? 'done' : s.write === at ? 'now' : 'todo'
            return <span key={i} lang="zh-TW" className={`wr-slot ${state}`} data-state={state}>{s.char}</span>
          })}
        </div>
      )}
      {givenNote}

      {word && (
        <div className="wr-cue">
          <div className="wr-cue-main">
            <div className="st-english">{word.english}</div>
            <Reading pinyin={word.pinyin} className="big" />
          </div>
          <PlayButton onClick={() => { playWord(word).catch(() => {}) }} label={T.play(word.english)} />
        </div>
      )}

      <div
        className="write-box wr-box"
        ref={box}
        role="img"
        aria-label={label}
        data-rep={shown}
        data-ci={at}
        data-char={cur}
        data-assisted={assisted ? 'true' : 'false'}
        data-armed={armed === key && !busy && !finished ? 'true' : 'false'}
      />
      <p className="note small wr-status" role="status" aria-live="polite">{status}</p>

      <div className="compare wr-actions">
        <button type="button" className="secondary" disabled={off} onClick={showMe}>{T.showMe}</button>
        <button type="button" className="secondary" disabled={off} onClick={nextStroke}>{T.nextStroke}</button>
      </div>
      {!finished && (
        <div className="wr-skips">
          <button type="button" className="ghost" onClick={() => onSkip(false)}>{T.cantWrite}</button>
          {canSkipRest && <button type="button" className="ghost" onClick={() => onSkip(true)}>{T.skipRest}</button>}
        </div>
      )}
    </div>
  )
}

const unassistedOf = (r: WriteCharResult) => r.reps.filter((x) => !x.assisted).length
const mistakesOf = (r: WriteCharResult) => r.reps.reduce((n, x) => n + repMistakes(x), 0)
const mistakesLine = (r: WriteCharResult) => { const m = mistakesOf(r); return m === 0 ? T.noMistakes : T.mistakes(m) }

/** Shown after the last rep: calm, no right/wrong. `results` are the word's characters, in order. */
export function WriteSheet({ results, word: whole, onContinue }: { results: WriteCharResult[]; /** The whole word (with any filled-in characters); default: the results' characters. */ word?: string; onContinue: () => void }) {
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => { button.current?.focus({ preventScroll: true }) }, [])
  // Say the word once the sheet's verdict sound is over (the "say the word after you answer" setting), qualified or not.
  useEffect(() => {
    const w = WORDS_BY_ID.get(results[0]?.wordId ?? '')
    if (!w || !getSettings().speakCorrect) return
    const t = setTimeout(() => { playWord(w)?.catch?.(() => {}) }, SPEAK_AFTER_SFX_MS)
    return () => { clearTimeout(t); stopAudio() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const all = results.every((r) => r.qualified)
  const one = results.length === 1 ? results[0] : null
  return (
    <div className="gl-sheet gl-sheet-write" role="group" aria-label={one ? T.charDone : T.wordDone} data-qualified={all ? 'true' : 'false'}>
      <p className="gl-sheet-title"><span lang="zh-TW">{whole || results.map((r) => r.char).join('')}</span>{T.titleDone}</p>
      {one
        ? <p className="gl-sheet-note">{T.oneDone(T.reps(unassistedOf(one), one.reps.length, mistakesLine(one)))}</p>
        : (
          <ul className="gl-sheet-note wr-results">
            {results.map((r, i) => (
              <li key={i} data-qualified={r.qualified ? 'true' : 'false'}>
                <span lang="zh-TW">{r.char}</span>{tr(': ', '：')}{T.reps(unassistedOf(r), r.reps.length, mistakesLine(r))} · {r.qualified ? T.qualified : T.keepPractising}
              </li>
            ))}
          </ul>
        )}
      {one && <p className="gl-sheet-answer"><strong>{one.qualified ? T.qualified : T.keepPractising}</strong></p>}
      <button ref={button} type="button" className="primary gl-continue" onClick={onContinue}>{T.continue}</button>
    </div>
  )
}
