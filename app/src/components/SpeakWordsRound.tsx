// "Say it in Chinese": a quick round of 3-6 words in one question (owner, 2026-12, after Duolingo's "Say the words").
// Rules and state machine: lib/speech/wordRound.ts. Used by the guided lesson (steps/SpeakWords.tsx) and the practice
// Speaking drill (Review.tsx).
//
// Listening: ONE speech-recognition session for the whole round, started by the first tap on the microphone and kept
// across the cards (each card reads only what was heard after it appeared). On iPhone every start of recognition plays
// the system dictation sound, which a web page cannot switch off, so the round starts it once instead of once per card
// (and never again for a retry). Words come from the recogniser only (no recording, no tone chart): a right word is
// accepted the moment it is heard; anything else is judged when the engine finalises it or after a short pause.
// Without recognition (Firefox, word checking off, permission refused) each card offers "Show answer" and the learner
// says how it went.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { playWord } from '../lib/audio'
import { beginRecordingSession } from '../lib/audioSession'
import { playSfx } from '../lib/sfx'
import type { HeardSegment } from '../lib/speechMatch'
import { canRecognize, leaveSpeaking, probeOnDeviceRecognition, startRecognition, type RecognitionSession } from '../lib/voice'
import { noteSpeechError, speechDenied, DENIED_ERRORS } from '../lib/wordCheck'
import {
  classifyHeard, initRound, roundPerfect, roundRight, roundStep, sfxOf,
  type RoundAction, type RoundEvent, type RoundState, type RoundWord, type WordResult,
} from '../lib/speech/wordRound'
import { WORDS_BY_ID } from '../lib/vocab'
import { Reading } from './Reading'
import { SPEAK_MORE as S, LESSON_SPEAK } from '../lib/l10n/lesson'
import './liveSpeech.css'
import './speakWords.css'

/** A word that is not clearly right is judged after this much quiet following the last interim result. */
export const ROUND_IDLE_MS = 1200
/** The turned card stays this long before the next one. */
export const ROUND_SHOW_MS = 1300
/** Listening stops after this long without any Chinese heard on a card (tap the microphone again). */
export const ROUND_NO_SPEECH_MS = 9000
/** Per-card sounds are quieter than a whole question's. */
const CARD_SFX_VOLUME = 0.55

export interface SpeakWordsRoundProps {
  words: readonly RoundWord[]
  /** Every transition that means something (a retry prompt, a card resolved, the summary). */
  onEvent?: (event: RoundEvent, state: RoundState) => void
  /** The summary is up: the results, one per word. */
  onDone: (results: WordResult[]) => void
}

export function SpeakWordsRound({ words, onEvent, onDone }: SpeakWordsRoundProps) {
  const [state, setState] = useState<RoundState>(() => initRound(words))
  const latest = useRef(state)
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [note, setNote] = useState<string | null>(null)
  /** No recogniser, or it was refused: the learner shows the answer and says how it went. */
  const [selfMode, setSelfMode] = useState(() => !canRecognize || !!speechDenied())
  const [selfShown, setSelfShown] = useState(false)
  const session = useRef<RecognitionSession | null>(null)
  const endAudio = useRef<(() => void) | null>(null)
  /** Segments heard before the current card (or its retry) began: they belong to earlier words. */
  const offset = useRef(0)
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const quiet = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const alive = useRef(true)
  const done = useRef(false)

  const stopListening = useCallback(() => {
    clearTimeout(idle.current)
    clearTimeout(quiet.current)
    const s = session.current
    session.current = null
    s?.abort()
    endAudio.current?.()
    endAudio.current = null
    if (alive.current) setListening(false)
  }, [])

  useEffect(() => {
    alive.current = true
    if (canRecognize) void probeOnDeviceRecognition()
    return () => {
      alive.current = false
      stopListening()
      leaveSpeaking()
    }
  }, [stopListening])

  const act = useCallback((action: RoundAction) => {
    const r = roundStep(latest.current, action)
    if (r.state === latest.current) return
    latest.current = r.state
    setState(r.state)
    setInterim('')
    const ev = r.event
    const sound = sfxOf(ev)
    if (sound) playSfx(sound, CARD_SFX_VOLUME)
    // What was heard so far belongs to this try: the next try (or card) listens afresh.
    offset.current = session.current?.segments().length ?? offset.current
    clearTimeout(idle.current)
    if (ev.kind === 'summary') {
      stopListening()
      if (roundPerfect(r.state.results)) playSfx('complete')
      if (!done.current) { done.current = true; onDone(r.state.results.map((x) => x ?? 'missed')) }
    }
    if (ev.kind !== 'none') onEvent?.(ev, r.state)
    if (ev.kind === 'none' && r.state.phase === 'asking') setSelfShown(false)
  }, [onDone, onEvent, stopListening])

  /** Re-arms the "nothing heard" timeout for the current card. */
  const armQuiet = useCallback(() => {
    clearTimeout(quiet.current)
    quiet.current = setTimeout(() => {
      if (!alive.current || !session.current) return
      stopListening()
      setNote(S.noSpeech)
    }, ROUND_NO_SPEECH_MS)
  }, [stopListening])

  const judge = useCallback((segs: HeardSegment[], final: boolean) => {
    const s = latest.current
    if (s.phase !== 'asking' && s.phase !== 'retry') return
    const mine = segs.slice(offset.current)
    const word = s.words[s.index]
    const heard = classifyHeard(word.hanzi, mine)
    if (heard === null) return
    armQuiet()
    setInterim(mine.map((x) => x.alternatives[0] ?? '').join(''))
    clearTimeout(idle.current)
    // Right: at once. Otherwise wait for the engine's final text, or a short pause.
    if (heard === 'right' || final) { act({ type: 'heard', heard }); return }
    idle.current = setTimeout(() => {
      const again = classifyHeard(word.hanzi, (session.current?.segments() ?? segs).slice(offset.current))
      if (again && latest.current === s) act({ type: 'heard', heard: again })
    }, ROUND_IDLE_MS)
  }, [act, armQuiet])

  const startListening = () => {
    setNote(null)
    if (session.current) return
    endAudio.current = beginRecordingSession()
    offset.current = 0
    const s = startRecognition({
      phrases: words.map((w) => w.hanzi),
      maxRestarts: 30,
      onUpdate: (segs) => {
        if (!alive.current || session.current !== s) return
        const last = segs[segs.length - 1]
        judge(segs, !!last?.final)
      },
      onError: (code) => {
        noteSpeechError(code)
        if (!alive.current) return
        if (DENIED_ERRORS.has(code) || code === 'network' || code === 'language-not-supported') { setSelfMode(true); setNote(S.micProblem) }
      },
      onEnd: () => {
        if (!alive.current || session.current !== s) return
        session.current = null
        endAudio.current?.()
        endAudio.current = null
        setListening(false)
      },
    })
    if (!s || s.finished) {
      endAudio.current?.()
      endAudio.current = null
      setSelfMode(true)
      setNote(S.micProblem)
      return
    }
    session.current = s
    offset.current = s.segments().length
    setListening(true)
    armQuiet()
  }

  // The turned card stays a moment, then the next one comes.
  useEffect(() => {
    if (state.phase !== 'shown') return
    const t = setTimeout(() => act({ type: 'next' }), ROUND_SHOW_MS)
    return () => clearTimeout(t)
  }, [state.phase, state.index, act])

  // A new card (or its retry) starts listening where the last one left off.
  useEffect(() => {
    offset.current = session.current?.segments().length ?? 0
    if (session.current) armQuiet()
  }, [state.index, state.phase, armQuiet])

  const word = state.words[state.index] as RoundWord | undefined
  const phase = state.phase
  const result = word ? state.results[state.index] : null
  const turned = phase === 'shown' || (selfMode && selfShown)
  const tone = result === 'missed' ? 'miss' : result ? 'right' : phase === 'retry' ? 'retry' : ''

  if (phase === 'summary') return <RoundSummary state={state} />

  return (
    <div className="sw" data-phase={phase} data-index={state.index}>
      <p className="sw-count note small">{S.wordOf(state.index + 1, state.words.length)}</p>
      <div className={`sw-card ${turned ? 'sw-turned' : ''} ${tone ? `sw-${tone}` : ''}`} key={state.index}>
        <div className="sw-inner">
          <div className="sw-face sw-front" aria-hidden={turned}>
            <span className="sw-english">{word?.english}</span>
          </div>
          <div className="sw-face sw-back" aria-hidden={!turned}>
            <span className="sw-hanzi" lang="zh-TW">{word?.hanzi}</span>
            {word && <Reading pinyin={word.pinyin} />}
            {result && <span className="sw-mark">{result === 'right' ? S.right : result === 'second' ? `${S.right} ${S.secondTry}` : state.skipped[state.index] ? S.skipped : S.missed}</span>}
          </div>
        </div>
      </div>
      <p className="sw-status" role="status" aria-live="polite">
        {phase === 'retry' ? (state.first === 'close' ? S.almost : S.notQuite)
          : phase === 'shown' && word ? `${result === 'missed' ? (state.skipped[state.index] ? S.skipped : S.missed) : S.right} ${word.hanzi} ${word.pinyin}`
            : note ?? (selfMode ? S.noRecognition : listening ? S.listeningWord : S.tapMic)}
      </p>
      {interim && (phase === 'asking' || phase === 'retry') && <p className="sw-heard note small" lang="zh-TW">{S.heard(interim)}</p>}

      {(phase === 'asking' || phase === 'retry') && !selfMode && (
        <div className="sw-controls">
          <button
            type="button"
            className={`sw-mic ${listening ? 'sw-on' : ''}`}
            aria-pressed={listening}
            aria-label={listening ? S.stopMic : S.startMic}
            onClick={() => (listening ? stopListening() : startListening())}
          >
            {listening
              ? <span className="sw-bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>
              : <span className="sw-mic-icon" aria-hidden="true">🎤</span>}
          </button>
          <button type="button" className="secondary sw-skip" aria-label={S.skipLabel} onClick={() => act({ type: 'skip' })}>↻ {S.skip}</button>
        </div>
      )}
      {(phase === 'asking' || phase === 'retry') && selfMode && (
        selfShown
          ? (
            <div className="sw-controls">
              <button type="button" className="secondary sw-self-no" onClick={() => act({ type: 'skip' })}>{LESSON_SPEAK.notYet}</button>
              <button type="button" className="primary sw-self-yes" onClick={() => act({ type: 'heard', heard: 'right' })}>{LESSON_SPEAK.gotIt}</button>
            </div>
          )
          : (
            <div className="sw-controls">
              <button type="button" className="primary sw-show" onClick={() => { setSelfShown(true); if (word) void playWord(word.wordId).catch(() => {}) }}>{S.showAnswer}</button>
              <button type="button" className="secondary sw-skip" aria-label={S.skipLabel} onClick={() => act({ type: 'skip' })}>↻ {S.skip}</button>
            </div>
          )
      )}
    </div>
  )
}

/** The end of the round: every word with how it went, and the celebration for a perfect round. */
export function RoundSummary({ state }: { state: RoundState }) {
  const perfect = roundPerfect(state.results)
  const right = roundRight(state.results)
  const rows = useMemo(() => state.words.map((w, i) => ({ w, r: state.results[i] ?? 'missed', skipped: state.skipped[i] })), [state])
  return (
    <div className={`sw-summary${perfect ? ' sw-perfect' : ''}`} data-perfect={perfect ? 'true' : 'false'} data-right={right}>
      {perfect
        ? (
          <p className="ls-perfect sw-perfect-badge" role="status">
            <span className="ls-burst" aria-hidden="true">{Array.from({ length: 12 }, (_, i) => <i key={i} style={{ rotate: `${i * 30}deg` }} />)}</span>
            <span className="ls-perfect-text">{S.perfectRound}</span>
          </p>
        )
        : <p className="sw-summary-score" role="status">{S.wordsRight(right, state.words.length)}</p>}
      <h3 className="sw-summary-title">{S.summaryTitle}</h3>
      <ul className="sw-list">
        {rows.map(({ w, r, skipped }) => (
          <li key={w.wordId} className={`sw-row sw-row-${r}`}>
            <span className="sw-row-mark" aria-hidden="true">{r === 'missed' ? '✗' : '✓'}</span>
            <span className="sw-row-word">
              <span className="sw-row-hanzi" lang="zh-TW">{w.hanzi}</span>
              <Reading pinyin={w.pinyin} />
            </span>
            <span className="sw-row-english">{w.english}</span>
            <span className="sw-row-status">{r === 'right' ? S.right : r === 'second' ? S.secondTry : skipped ? S.skipped : S.missed}</span>
            {WORDS_BY_ID.has(w.wordId) && (
              <button type="button" className="ghost sw-row-play" aria-label={`${S.playWord}: ${w.hanzi}`} onClick={() => void playWord(w.wordId).catch(() => {})}>▶</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
