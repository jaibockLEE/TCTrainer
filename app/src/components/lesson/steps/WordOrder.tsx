// word-order: tap tiles from the bank into the answer row (tap a placed tile, or Backspace, to
// return it). Prompt is English text or audio. Response: { placed: Seg[] } in placed order.
// Exposes Check via setCheckable (or an inline button when the host doesn't provide it).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { gradesPunctuation } from '../../../lib/lesson/grade'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import type { Seg } from '../../../lib/lesson/types'
import { isPunctTile, missingBankKeys, missingTiles, MISSING_LABEL, tileFeedback } from '../../../lib/lesson/tiles'
import { showReading } from './reading'
import {
  ClipControls, Mixed, Prompt, TextHint, TileBank, useCheckable, useClip, useStopwatch, usePromptFocus,
  useTextHint, type StepProps, type Tile,
} from './common'

type Step = Extract<ExerciseStep, { type: 'word-order' }>

export function WordOrder({ step, player, onAnswer, feedback, setCheckable, autoPlay = true }: StepProps<Step>) {
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  const graded = feedback !== null
  const bank = useMemo<Tile[]>(() => step.bank.map((seg, i) => ({ key: String(i), seg })), [step.bank])
  const [order, setOrder] = useState<string[]>([]) // bank keys in placed order
  const root = useRef<HTMLDivElement>(null)
  const audioPrompt = 'audio' in step.prompt ? step.prompt : null
  const answerText = step.answer.map((s) => s.h).join('')
  const clip = useClip(player, audioPrompt?.audio, audioPrompt?.tts ?? answerText, audioPrompt !== null && autoPlay)
  const hint = useTextHint(clip.replays, graded)

  const place = useCallback((key: string) => setOrder((o) => (o.includes(key) ? o : [...o, key])), [])
  const unplace = useCallback((key: string) => setOrder((o) => o.filter((k) => k !== key)), [])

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
    <div className="st" ref={root}>
      <Prompt focusRef={focusRef}>{audioPrompt ? 'Listen, then tap the words in the order you heard them' : 'Tap the Chinese words in order to build this sentence'}</Prompt>
      {audioPrompt ? (
        <>
          <ClipControls clip={clip} />
          <TextHint hint={hint}><Mixed text={answerText} /></TextHint>
        </>
      ) : (
        <p className="st-english"><Mixed text={'english' in step.prompt ? step.prompt.english : ''} /></p>
      )}
      <div className={`st-answer-row ${state ? `st-${state}` : ''}`}>
        <TileBank
          tiles={answerTiles}
          onTap={unplace}
          disabled={graded}
          label={`Your answer: ${answerTiles.map((t) => t.seg.h).join(' ') || 'empty'}`}
          state={state}
          showReading={reading}
          live
          empty={<span className="st-empty-hint">Tap the words below</span>}
        />
      </div>
      {statuses && (
        <div className="st-legend" data-testid="tile-legend">
          <span><b className="st-t-right" aria-hidden="true">✓</b> right place</span>
          <span><b className="st-t-misplaced" aria-hidden="true">↔</b> wrong place</span>
          <span><b className="st-t-absent" aria-hidden="true">✗</b> not in sentence</span>
          {missingKeys.size > 0 && <span data-testid="tile-legend-missing"><b className="st-t-missing" aria-hidden="true">+</b> {MISSING_LABEL}</span>}
        </div>
      )}
      {missing > 0 && <p className="st-missing" role="status">{missing} block{missing === 1 ? '' : 's'} missing.</p>}
      {graded && feedback.nearMiss && <p className="st-near-miss" role="status">Right words, wrong order.</p>}
      {graded && feedback.punctOnly && <p className="st-near-miss" role="status">Right words. Check the punctuation.</p>}
      <TileBank tiles={bankTiles} onTap={place} disabled={graded} label="Word bank" showReading={reading} />
      {inline && !graded && (
        <button type="button" className="primary st-check" disabled={order.length === 0} onClick={stableCheck}>Check</button>
      )}
    </div>
  )
}
