// "Say it in Chinese": a quick round of 3-6 words in one question (owner, 2026-12, after Duolingo's "Say the words").
// Rules and state machine: lib/speech/wordRound.ts. Used by the guided lesson (steps/SpeakWords.tsx) and the practice
// Speaking drill (Review.tsx).
//
// The words are a stack of cards: the card on top shows the English, up to two cards peek out behind it, and the stack
// shrinks as words are done. EVERY attempt turns the card over (3D) to the Chinese and its pinyin: green when right, amber
// when close, wrong or skipped (Duolingo-like); it holds ~1.2 s, then a decided card slides away and a card missed the
// first time slides to the back of the stack ("We'll come back to this one"). Reduced motion: crossfades, nothing slides
// or turns. The card is a FIXED box in every state (speakWords.css: the stack has an explicit width and height that do
// not depend on the text around it; both faces are absolutely positioned and fill it; long text gets smaller inside).
//
// After every attempt that is NOT right (close, wrong, Skip, a first miss going to the back, a failed comeback) the word
// is played (lib/speech/attemptAudio.ts: after the wrong sound when there is one, after the turn otherwise; the "Say the
// word or sentence after you answer" setting is the switch); a right attempt plays only the right sound. The round does
// not listen while it plays (`hearing`), so the recogniser never takes the app's own voice for the learner's, and a tap
// on the microphone meanwhile waits for the word to finish instead of cutting it off (on iPhone, opening the microphone
// interrupts playback).
//
// Listening: ONE speech-recognition session for the whole round, started by the first tap on the microphone and kept
// across the cards (each card reads only what was heard after it appeared). On iPhone every start of recognition plays
// the system dictation sound, which a web page cannot switch off, so the round starts it once instead of once per card.
// Words come from the recogniser only (no recording, no tone chart): a right word is accepted the moment it is heard;
// anything else is judged when the engine finalises it or after a short pause.
// Without recognition (Firefox, word checking off, permission refused) each card offers "Show answer" and the learner
// says how it went.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { playWord, speakText, stopAudio, wordPlaying } from '../lib/audio'
import { beginRecordingSession } from '../lib/audioSession'
import { playSfx } from '../lib/sfx'
import { latinNoteText, matchSegments, type HeardSegment } from '../lib/speechMatch'
import { canRecognize, leaveSpeaking, probeOnDeviceRecognition, startRecognition, type RecognitionSession } from '../lib/voice'
import { noteSpeechError, speechDenied, DENIED_ERRORS } from '../lib/wordCheck'
import {
  cardsLeft, classifyHeard, initRound, isComeback, roundPerfect, roundRight, roundStep, sfxOf,
  type RoundAction, type RoundEvent, type RoundState, type RoundWord, type WordResult,
} from '../lib/speech/wordRound'
import { attemptAudioDelay, useAttemptAudio } from '../lib/speech/attemptAudio'
import { WORDS_BY_ID } from '../lib/vocab'
import { MicButton } from './MicButton'
import { Reading } from './Reading'
import { SPEAK_MORE as S, LESSON_SPEAK } from '../lib/l10n/lesson'
import './liveSpeech.css'
import './speakWords.css'

/** A word that is not clearly right is judged after this much quiet following the last interim result. */
export const ROUND_IDLE_MS = 1200
/** The turn takes this long (speakWords.css .sw-inner transition). */
const TURN_MS = 420
/** The turned card stays this long before the next one: the turn, then ~1.2 s to read it. */
export const ROUND_SHOW_MS = TURN_MS + 1200
/** A card missed the first time stays turned this long, then goes to the back ("We'll come back to this one"). */
export const ROUND_LATER_MS = TURN_MS + 1200
/** After a first miss (no sound) the word plays once the card has turned. */
const LATER_AUDIO_MS = TURN_MS + 80
/** A tap on the microphone while the word plays waits at most this long for it to end. */
const MIC_WAIT_MAX_MS = 4500
/** Listening stops after this long without any Chinese heard on a card (tap the microphone again). */
export const ROUND_NO_SPEECH_MS = 9000
/** The round stops waiting for the word's audio to end after this long (a voice that never says it has finished). */
const DEAF_MAX_MS = 4000
/** A card leaving the stack animates this long. */
const LEAVE_MS = 420
/** Cards peeking out behind the one on top. */
const PEEKS = 2
/** Per-card sounds are quieter than a whole question's. */
const CARD_SFX_VOLUME = 0.55

export interface SpeakWordsRoundProps {
  words: readonly RoundWord[]
  /** Every transition that means something (a card going to the back, a card decided, the summary). */
  onEvent?: (event: RoundEvent, state: RoundState) => void
  /** The summary is up: the results, one per word. */
  onDone: (results: WordResult[]) => void
}

/** Text-length classes, so long English or hanzi get smaller inside the fixed-size card instead of resizing it. */
const englishSize = (t: string) => (t.length > 60 ? ' sw-xlong' : t.length > 28 ? ' sw-long' : '')
const hanziSize = (t: string) => ([...t].length > 5 ? ' sw-xlong' : [...t].length > 3 ? ' sw-long' : '')

/** The word's own recording, or the computer voice for a word not in the word list. */
function sayWord(w: RoundWord) {
  if (WORDS_BY_ID.has(w.wordId)) void playWord(w.wordId).catch(() => {})
  else speakText(w.hanzi)
}

interface Leaving { key: number; word: RoundWord; turned: boolean; tone: string; back: boolean }

export function SpeakWordsRound({ words, onEvent, onDone }: SpeakWordsRoundProps) {
  const [state, setState] = useState<RoundState>(() => initRound(words))
  const latest = useRef(state)
  const [listening, setListening] = useState(false)
  const [interim, setInterim] = useState('')
  const [note, setNote] = useState<string | null>(null)
  /** No recogniser, or it was refused: the learner shows the answer and says how it went. */
  const [selfMode, setSelfMode] = useState(() => !canRecognize || !!speechDenied())
  const [selfShown, setSelfShown] = useState(false)
  /** The card that just left the stack (animating away or to the back). */
  const [leaving, setLeaving] = useState<Leaving | null>(null)
  /** False while the word of the last attempt is (about to be) played: nothing heard then counts. */
  const [hearing, setHearing] = useState(true)
  const deaf = useRef(false)
  const deafTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** A microphone tap waiting for the word to finish (startListening). */
  const micWait = useRef<ReturnType<typeof setInterval> | undefined>(undefined)
  const session = useRef<RecognitionSession | null>(null)
  const endAudio = useRef<(() => void) | null>(null)
  /** Segments heard before the current card began (or before its word stopped playing): they belong to earlier words. */
  const offset = useRef(0)
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const quiet = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const alive = useRef(true)
  const done = useRef(false)
  const audio = useAttemptAudio(stopAudio)

  const stopListening = useCallback(() => {
    clearTimeout(idle.current)
    clearTimeout(quiet.current)
    clearInterval(micWait.current)
    micWait.current = undefined
    const s = session.current
    session.current = null
    s?.abort()
    endAudio.current?.()
    endAudio.current = null
    if (alive.current) setListening(false)
  }, [])

  /** Listening again: what was heard so far (the app's own voice included) is not the learner's answer. */
  const endDeaf = useCallback(() => {
    clearInterval(deafTimer.current)
    deaf.current = false
    offset.current = session.current?.segments().length ?? offset.current
    clearTimeout(idle.current)
    if (alive.current) { setHearing(true); setInterim('') }
  }, [])

  /** Not listening until the word that is about to play (after `delay`) has finished. */
  const deafUntilPlayed = useCallback((delay: number) => {
    deaf.current = true
    setHearing(false)
    clearInterval(deafTimer.current)
    const t0 = Date.now()
    deafTimer.current = setInterval(() => {
      const t = Date.now() - t0
      if (t < delay + 250) return
      if (wordPlaying() && t < delay + DEAF_MAX_MS) return
      endDeaf()
    }, 100)
  }, [endDeaf])

  useEffect(() => {
    alive.current = true
    if (canRecognize) void probeOnDeviceRecognition()
    return () => {
      alive.current = false
      clearInterval(deafTimer.current)
      clearTimeout(leaveTimer.current)
      stopListening()
      leaveSpeaking()
    }
  }, [stopListening])

  const act = useCallback((action: RoundAction) => {
    const prev = latest.current
    const r = roundStep(prev, action)
    if (r.state === prev) return
    latest.current = r.state
    setState(r.state)
    setInterim('')
    const ev = r.event
    const sound = sfxOf(ev)
    if (sound) playSfx(sound, CARD_SFX_VOLUME)
    // After every attempt that is not right (a card going to the back too) the word is played, after the sound or the
    // turn; a right one plays only the right sound. The round does not listen meanwhile.
    if ((ev.kind === 'later' || ev.kind === 'resolved') && !selfMode) {
      const w = prev.words[ev.index]
      const correct = ev.kind === 'resolved' && ev.result !== 'missed'
      const delay = sound ? attemptAudioDelay(true) : LATER_AUDIO_MS
      if (audio.after(() => sayWord(w), { sfx: !!sound, delay, correct })) deafUntilPlayed(delay)
    }
    // The card on top leaves the stack: away when decided, to the back when it comes back later.
    if (action.type === 'next' && r.state.phase === 'asking') {
      const result = prev.results[prev.index]
      setLeaving({
        key: prev.pos, word: prev.words[prev.index], turned: prev.phase === 'shown' || prev.phase === 'later', back: prev.phase === 'later',
        tone: prev.phase === 'later' ? 'later' : result === 'missed' ? 'miss' : 'right',
      })
      clearTimeout(leaveTimer.current)
      leaveTimer.current = setTimeout(() => { if (alive.current) setLeaving(null) }, LEAVE_MS)
    }
    // What was heard so far belongs to this attempt: the next card listens afresh.
    offset.current = session.current?.segments().length ?? offset.current
    clearTimeout(idle.current)
    if (ev.kind === 'summary') {
      stopListening()
      if (roundPerfect(r.state.results)) playSfx('complete')
      if (!done.current) { done.current = true; onDone(r.state.results.map((x) => x ?? 'missed')) }
    }
    if (ev.kind !== 'none') onEvent?.(ev, r.state)
    if (ev.kind === 'none' && r.state.phase === 'asking') setSelfShown(false)
  }, [onDone, onEvent, stopListening, audio, deafUntilPlayed, selfMode])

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
    if (s.phase !== 'asking' || deaf.current) return
    const mine = segs.slice(offset.current)
    const word = s.words[s.index]
    const heard = classifyHeard(word.hanzi, mine)
    if (heard === null) return
    armQuiet()
    // What was heard, with what an English word sounded like ("Zero ≈ jīròu") when the recogniser wrote one.
    const said = mine.map((x) => x.alternatives[0] ?? '').join('')
    const note = latinNoteText(matchSegments(word.hanzi, mine))
    setInterim(note ? `${said} (${note})` : said)
    clearTimeout(idle.current)
    // Right: at once. Otherwise wait for the engine's final text, or a short pause.
    if (heard === 'right' || final) { act({ type: 'heard', heard }); return }
    idle.current = setTimeout(() => {
      if (deaf.current) return
      const again = classifyHeard(word.hanzi, (session.current?.segments() ?? segs).slice(offset.current))
      if (again && latest.current === s) act({ type: 'heard', heard: again })
    }, ROUND_IDLE_MS)
  }, [act, armQuiet])

  /**
   * The microphone tapped: listen. While the last attempt's word is still due or playing it is NOT cut off (that was the
   * missing sound after a miss when listening had stopped by itself and the learner tapped again at once): the microphone
   * opens once the word has finished (at most MIC_WAIT_MAX_MS), the button already showing that it is on.
   */
  const startListening = () => {
    setNote(null)
    if (session.current || micWait.current) return
    if (audio.pending() || wordPlaying()) {
      setListening(true)
      let waited = 0
      micWait.current = setInterval(() => {
        waited += 100
        if ((audio.pending() || wordPlaying()) && waited < MIC_WAIT_MAX_MS) return
        clearInterval(micWait.current)
        micWait.current = undefined
        if (alive.current) openMic()
      }, 100)
      return
    }
    openMic()
  }

  const openMic = () => {
    if (session.current) return
    // Never listen over the app's own voice (startListening waited for it; this silences anything left).
    audio.stop()
    if (deaf.current) endDeaf()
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
      setListening(false)
      return
    }
    session.current = s
    offset.current = s.segments().length
    setListening(true)
    armQuiet()
  }

  // The turned card stays a moment (a card going to the back a little less), then the next one comes.
  useEffect(() => {
    if (state.phase !== 'shown' && state.phase !== 'later') return
    const t = setTimeout(() => act({ type: 'next' }), state.phase === 'shown' ? ROUND_SHOW_MS : ROUND_LATER_MS)
    return () => clearTimeout(t)
  }, [state.phase, state.pos, act])

  // A new card starts listening where the last one left off.
  useEffect(() => {
    offset.current = session.current?.segments().length ?? 0
    if (session.current) armQuiet()
  }, [state.pos, state.phase, armQuiet])

  const word = state.words[state.index] as RoundWord | undefined
  const phase = state.phase
  const result = word ? state.results[state.index] : null
  // Every attempt turns the card: decided ('shown') and a first miss going to the back ('later') alike.
  const turned = phase === 'shown' || phase === 'later' || (selfMode && selfShown)
  const laterMark = state.first === 'skip' ? S.skipped : state.first === 'close' ? S.almost : S.notQuite
  const tone = result === 'missed' ? 'miss' : result ? 'right' : phase === 'later' ? 'later' : ''
  const comeback = isComeback(state)
  const peeks = Math.min(PEEKS, Math.max(0, cardsLeft(state) - 1))

  const resultLine = phase === 'later' ? (state.first === 'close' ? S.laterAlmost : S.later)
    : phase === 'shown' && word ? `${result === 'missed' ? (state.skipped[state.index] ? S.skipped : S.missed) : S.right} ${word.hanzi} ${word.pinyin}`
      : null
  /** "Heard: …" while a card is asked: under the buttons, never above the microphone. */
  const heardLine = interim && phase === 'asking' ? S.heard(interim) : null
  const status = resultLine ?? note ?? (selfMode ? S.noRecognition : listening ? S.listeningWord : S.tapMic)
  const visible = resultLine ?? note ?? heardLine ?? (selfMode ? S.noRecognition : null)

  if (phase === 'summary') return <RoundSummary state={state} />

  return (
    <div className="sw" data-phase={phase} data-index={state.index} data-pos={state.pos} data-comeback={comeback ? 'true' : 'false'}
      data-hearing={phase === 'asking' && hearing ? 'true' : 'false'}>
      <p className="sw-count note small">{comeback ? S.comingBack : S.wordOf(state.pos + 1, state.words.length)}</p>
      <div className="sw-stack" data-left={cardsLeft(state)}>
        {Array.from({ length: peeks }, (_, k) => peeks - k).map((d) => <div key={d} className={`sw-peek sw-peek-${d}`} aria-hidden="true" />)}
        <div className={`sw-card ${turned ? 'sw-turned' : ''} ${tone ? `sw-${tone}` : ''}`} key={state.pos}>
          <div className="sw-inner">
            <div className="sw-face sw-front" aria-hidden={turned}>
              {comeback && <span className="sw-again-tag" aria-hidden="true">↻</span>}
              <span className={`sw-english${englishSize(word?.english ?? '')}`}>{word?.english}</span>
            </div>
            <div className="sw-face sw-back" aria-hidden={!turned}>
              <span className={`sw-hanzi${hanziSize(word?.hanzi ?? '')}`} lang="zh-TW">{word?.hanzi}</span>
              {word && <Reading pinyin={word.pinyin} />}
              {result && <span className="sw-mark">{result === 'right' ? S.right : result === 'second' ? `${S.right} ${S.secondTry}` : state.skipped[state.index] ? S.skipped : S.missed}</span>}
              {!result && phase === 'later' && <span className="sw-mark">{laterMark}</span>}
            </div>
          </div>
        </div>
        {leaving && (
          <div className={`sw-gone ${leaving.back ? 'sw-gone-back' : 'sw-gone-away'} sw-${leaving.tone}`} key={`gone-${leaving.key}`} aria-hidden="true">
            {leaving.turned
              ? <><span className={`sw-hanzi${hanziSize(leaving.word.hanzi)}`} lang="zh-TW">{leaving.word.hanzi}</span><Reading pinyin={leaving.word.pinyin} /></>
              : <span className={`sw-english${englishSize(leaving.word.english)}`}>{leaving.word.english}</span>}
          </div>
        )}
      </div>
      {/* What is going on, for screen readers (owner, 2026-12: no text between the card and the microphone, which never
          moves). What the learner must SEE (the result of the flip, a problem) shows in the slot under the buttons. */}
      <p className="sw-status sr-only" role="status" aria-live="polite">{status}</p>

      {/* The microphone stays while a turned card is shown (listening carries on across the cards), so it never moves. */}
      {(phase === 'asking' || phase === 'shown' || phase === 'later') && !selfMode && (
        <div className="sw-controls">
          <MicButton
            className="sw-mic"
            listening={listening}
            pressed={listening}
            label={listening ? S.stopMic : S.startMic}
            onClick={() => (listening ? stopListening() : startListening())}
          />
          <button type="button" className="secondary sw-skip" aria-label={S.skipLabel} disabled={phase !== 'asking'} onClick={() => act({ type: 'skip' })}>↻ {S.skip}</button>
        </div>
      )}
      {phase === 'asking' && selfMode && (
        selfShown
          ? (
            <div className="sw-controls">
              <button type="button" className="secondary sw-self-no" onClick={() => act({ type: 'skip' })}>{LESSON_SPEAK.notYet}</button>
              <button type="button" className="primary sw-self-yes" onClick={() => act({ type: 'heard', heard: 'right' })}>{LESSON_SPEAK.gotIt}</button>
            </div>
          )
          : (
            <div className="sw-controls">
              <button type="button" className="primary sw-show" onClick={() => { setSelfShown(true); if (word) sayWord(word) }}>{S.showAnswer}</button>
              <button type="button" className="secondary sw-skip" aria-label={S.skipLabel} onClick={() => act({ type: 'skip' })}>↻ {S.skip}</button>
            </div>
          )
      )}
      <p className={`sw-msg note${visible && visible === heardLine ? ' sw-heard small' : ''}`} aria-hidden="true" lang={visible && visible === heardLine ? 'zh-TW' : undefined}>{visible}</p>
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
