// speak-line: hear the line (replay + slow), say it, get a tone check. Coach, not gate.
// ONE utterance feeds both checks: the tones come from our pitch analysis of the recording, the
// characters from the browser's speech recognition, which listens at the same time (voice.ts
// Capture). Where recognition cannot share the microphone the recording is kept and the learner
// can run a separate "check the words" listen. Same pipeline as exercises/Speak.tsx.
// Response: SpeakResponse. When nothing can be measured (no mic, denied, no clear voice, neutral
// tones only, no recognition) the student answers "Got it" / "Not yet" and that is sent as selfReport.
// A visible Skip is shown when the host passes `onSkip` (maps to the runner's SKIP action).
// Live words (owner, 2026-12): while recording, the recogniser's interim results light up the characters already heard
// (lib/speech/live.ts; never "missed" before the end). `step.hidden` = "Repeat after me": the text is hidden as word blanks
// that fill in as they are heard; "Show text (no XP)" reveals it (hintsUsed), and the review always reveals it.
// `step.wordId` = "Repeat after me" for a WORD: the word's recording plays (lib/speech/wordPlayer.ts), one blank per
// character. `step.read` = "Read this sentence aloud": the hanzi only, the pinyin behind a free "Show pinyin", the English
// once answered; nothing plays by itself (the ▶ buttons are there if the learner wants to hear it first).
// The microphone is the shared MicButton (its bars follow the real input level). After every recording that is NOT a pass
// ("Try again" too) the line is played once it is judged (lib/speech/attemptAudio.ts, "Say the word or sentence after you
// answer"); a pass plays only the right sound. It is stopped before the microphone opens again.
// One tap, one screen (owner, 2026-12): once a recording is judged, the right/wrong sound plays and the review shows the
// characters marked by what was heard (in place of the question's characters, not a second copy), the score in one
// row, a short tone chart with chips, and one row of ▶ / 🐢 / ▶ You / ↺ Try again. The host's single primary button
// ("Continue" in a lesson, "Next →" in practice, `onPending`) grades AND moves on; Try again re-records first.
import { useEffect, useMemo, useRef, useState } from 'react'
import { playSfx } from '../../../lib/sfx'
import { useSettings } from '../../../lib/settings'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { SENTENCE_TONE_PASS, type SpeakResponse } from '../../../lib/lesson/grade'
import { speechScoreFor } from '../../../lib/speech/adapt'
import { isPartial, speechTier } from '../../../lib/speech/score'
import { LiveMatcher } from '../../../lib/speech/live'
import { HiddenLine, LiveHanzi } from '../../LiveSpeech'
import { MicButton } from '../../MicButton'
import { answerSpeech } from '../../../lib/lesson/answerAudio'
import { useAttemptAudio } from '../../../lib/speech/attemptAudio'
import { wordClipPlayer } from '../../../lib/speech/wordPlayer'
import { Reading } from '../../Reading'
import { biasPhrases, matchSegments, speechVerdict, summarize, type HeardSegment } from '../../../lib/speechMatch'
import { analyzeLearner, CALIBRATION_RECORDINGS, loadVoiceProfile, type ToneAnalysis } from '../../../lib/tones/analyze'
import { expectedSyllables } from '../../../lib/tones/classify'
import { preparePlayback } from '../../../lib/audioSession'
import { micErrorMessage, resetMic } from '../../../lib/mic'
import { Capture, canRecognize, canRecord, leaveSpeaking, listenOnce, probeOnDeviceRecognition, type RecognitionOutcome } from '../../../lib/voice'
import { SpeechResult, SpokenChars } from '../../SpeechResult'
import { WordCheckNotice } from '../../WordCheckNotice'
import { useSpeechDenied } from '../../../lib/wordCheck'
import { ToneChart } from '../../ToneChart'
import {
  findLine, HanziReading, Mixed, PlayButton, Prompt, useClip, useStopwatch, usePromptFocus, type StepProps,
} from './common'
import { LESSON_SPEAK as T, LESSON_STEP, SPEAK_MORE as S } from '../../../lib/l10n/lesson'
import './speak.css'

type Step = Extract<ExerciseStep, { type: 'speak-line' }>

/** A judged attempt waiting for the host's one button: `commit()` sends it (with `advance`, so the host moves on). */
export interface PendingSpeak {
  response: SpeakResponse
  hintsUsed: number
  passed: boolean
  commit: () => void
}

export interface SpeakLineProps extends StepProps<Step> {
  /** Host maps this to the runner's SKIP action. Renders the visible Skip button when given. */
  onSkip?: () => void
  /**
   * One tap: called with the pending answer whenever a measured review is up (null otherwise). The host shows the one
   * primary button outside the scrolling area (always in view) and calls `commit()`. Without it the step shows its own
   * "Continue" button.
   */
  onPending?: (p: PendingSpeak | null) => void
  /** The guided lesson has hearts: the partial-credit note says none is lost (default true). */
  hearts?: boolean
}

type Phase = 'ready' | 'recording' | 'analyzing' | 'review'

export function SpeakLine({ step, lesson, player: linePlayer, onAnswer, feedback, autoPlay = true, onSkip, onPending, hearts = true }: SpeakLineProps) {
  const { toneStrictness } = useSettings()
  const denied = useSpeechDenied()
  const line = findLine(lesson, step.lineId)
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  // A word's "Repeat after me" plays the word's own recording instead of a lesson clip.
  const player = useMemo(() => (step.wordId ? wordClipPlayer(step.wordId, step.hanzi) : linePlayer), [step.wordId, step.hanzi, linePlayer])
  useEffect(() => () => { if (player !== linePlayer) player.dispose() }, [player, linePlayer])
  const reading = step.read === true
  /** "Read this sentence aloud": the pinyin is shown on request (free). */
  const [pinyinShown, setPinyinShown] = useState(false)
  const clip = useClip(player, step.audio ?? line?.audio, step.tts ?? line?.tts ?? step.hanzi, autoPlay && !reading)
  const expected = useMemo(() => expectedSyllables(step.pinyin), [step.pinyin])

  const [phase, setPhase] = useState<Phase>('ready')
  const [level, setLevel] = useState(0)
  const [micError, setMicError] = useState<string | null>(null)
  /** Microphone failures in a row; at two the learner is offered a full reset. */
  const [micFails, setMicFails] = useState(0)
  const [noSpeech, setNoSpeech] = useState(false)
  const [attempts, setAttempts] = useState(0)
  const [learner, setLearner] = useState<ToneAnalysis | null>(null)
  /** What speech recognition heard: from the recording itself, or from a separate listen. */
  const [heard, setHeard] = useState<{ segments: HeardSegment[]; outcome: RecognitionOutcome | 'separate' } | 'listening' | null>(null)
  const [clipUrl, setClipUrl] = useState<string | null>(null)
  const [calibration, setCalibration] = useState(() => loadVoiceProfile()?.recordings ?? 0)
  /** Characters heard so far in this recording (live, from interim results). */
  const [lit, setLit] = useState<ReadonlySet<number>>(() => new Set())
  /** "Repeat after me": the learner showed the text (the answer then earns no XP). */
  const [revealed, setRevealed] = useState(false)
  const hidden = step.hidden === true
  const matcher = useMemo(() => new LiveMatcher(step.hanzi), [step.hanzi])

  const capture = useRef(new Capture())
  const listener = useRef<{ cancel: () => void } | null>(null)
  const playback = useRef<HTMLAudioElement | null>(null)
  const stopping = useRef(false)
  const alive = useRef(true)
  const sent = useRef(false)
  const attemptAudio = useAttemptAudio(() => player.stop())
  /** The recording whose line was played (one playback per attempt). */
  const playedFor = useRef(0)

  useEffect(() => {
    alive.current = true
    const cap = capture.current
    if (canRecognize) void probeOnDeviceRecognition()
    return () => {
      alive.current = false
      cap.cancel()
      listener.current?.cancel()
      const el = playback.current
      if (el) { el.pause(); el.removeAttribute('src') }
      playback.current = null
      leaveSpeaking()
    }
  }, [])
  useEffect(() => () => { if (clipUrl) URL.revokeObjectURL(clipUrl) }, [clipUrl])

  const graded = feedback !== null
  const checked = learner?.syllables.filter((s) => s.correct !== null) ?? []
  const tonesRight = checked.filter((s) => s.correct).length
  const phrases = useMemo(() => biasPhrases(step.hanzi), [step.hanzi])
  const words = useMemo(() => {
    if (!heard || heard === 'listening' || !heard.segments.length) return null
    return matchSegments(step.hanzi, heard.segments)
  }, [heard, step.hanzi])
  const recognized = words ? words.pass : undefined
  const verdict = speechVerdict(recognized, checked.length ? tonesRight / checked.length : undefined, SENTENCE_TONE_PASS)
  // Words (60%) and tones (40%) become one score with partial credit (lib/speech/score.ts); 'none' = nothing measured.
  const score = useMemo(() => speechScoreFor(expected, words, learner), [expected, words, learner])
  const tier = score.used === 'none' ? null : speechTier(score)
  const measurable = score.used !== 'none'
  const partial = measurable && isPartial(score.score)
  const micUnavailable = !canRecord || micError !== null
  const needSelfReport = !graded && (micUnavailable || (phase === 'review' && !measurable)) && !(phase === 'recording' || phase === 'analyzing')

  // Once a recording is judged (the review is up), the line (or word) is played when the attempt is NOT a pass; a pass
  // gets only the right sound.
  const passed = measurable && score.passed
  useEffect(() => {
    if (phase !== 'review' || attempts === 0 || playedFor.current === attempts) return
    playedFor.current = attempts
    // The verdict sound when the recording is judged (the one tap that follows moves on silently): the chime for a pass,
    // the soft "not quite" otherwise. Nothing measured: no sound (the learner says how it went).
    if (measurable) playSfx(passed ? 'correct' : 'wrong')
    const speech = answerSpeech(step, lesson)
    if (speech?.kind === 'line' || speech?.kind === 'word') {
      attemptAudio.after(() => { player.play(speech.kind === 'line' ? speech.ref : undefined, speech.kind === 'line' ? speech.text : step.hanzi).catch(() => {}) }, { correct: passed, sfx: measurable })
    }
  }, [phase, attempts, step, lesson, player, attemptAudio, passed, measurable])

  const responseOf = (extra: Partial<SpeakResponse>): SpeakResponse => ({
    tonesRight, tonesChecked: checked.length, recognized, ...(words ? { chars: summarize(words) } : {}),
    ...(measurable ? { score: score.score } : {}), attempts, usedHint: revealed, ...extra,
  })
  const commit = (extra: Partial<SpeakResponse>, advance = false) => {
    if (sent.current || graded) return
    sent.current = true
    onAnswer(responseOf(extra), { ms: elapsed(), hintsUsed: revealed ? 1 : 0, ...(advance ? { advance: true } : {}) })
  }
  // The pending answer for the host's one button: offered while a measured review is up, withdrawn otherwise (Try again,
  // a separate word check). The latest state is read at the tap (commitRef).
  const commitRef = useRef(() => {})
  commitRef.current = () => commit({}, true)
  const ready = phase === 'review' && measurable && !graded
  const pendingKey = ready ? `${attempts}:${score.score}:${revealed}:${passed}` : ''
  useEffect(() => {
    if (!onPending) return
    if (!pendingKey) { onPending(null); return }
    onPending({ response: responseOf({}), hintsUsed: revealed ? 1 : 0, passed, commit: () => commitRef.current() })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey, onPending])
  // Leaving the step withdraws it.
  useEffect(() => () => onPending?.(null), [onPending])

  const stopRecording = async () => {
    if (stopping.current || !capture.current.recording) return
    stopping.current = true
    setLevel(0)
    setPhase('analyzing')
    try {
      // Stops the recording and the recognition together; waits a moment for the last words.
      const { blob, url, heard: segments, recognition } = await capture.current.stop()
      if (!alive.current) { URL.revokeObjectURL(url); return }
      setAttempts((n) => n + 1)
      setClipUrl(url)
      setHeard({ segments, outcome: recognition })
      const result = await analyzeLearner(blob, step.pinyin, toneStrictness).catch(() => null)
      if (!alive.current) return
      setLearner(result)
      setCalibration(loadVoiceProfile()?.recordings ?? 0)
      setPhase('review')
    } catch {
      if (alive.current) setPhase('ready')
    }
  }

  const startRecording = async () => {
    setMicError(null)
    setNoSpeech(false)
    setLearner(null)
    setHeard(null)
    matcher.reset()
    setLit(new Set())
    // Never record over playback: the line (or a pending one) stops before the microphone opens.
    attemptAudio.stop()
    player.stop()
    playback.current?.pause()
    stopping.current = false
    try {
      await capture.current.start({
        onLevel: setLevel,
        onSpeechEnd: () => { void stopRecording() },
        onNoSpeech: () => {
          capture.current.noSpeech()
          setLevel(0)
          setNoSpeech(true)
          setPhase('ready')
        },
      }, { recognize: canRecognize, phrases, onUpdate: (segs) => { if (alive.current) setLit(new Set(matcher.update(segs))) } })
      if (alive.current) { setMicFails(0); setPhase('recording') }
      else capture.current.cancel()
    } catch (e) {
      setMicError(micErrorMessage(e, T.micFallback))
      setMicFails((n) => n + 1)
      setPhase('ready')
    }
  }

  const playMine = () => {
    if (!clipUrl) return
    attemptAudio.stop()
    player.stop()
    preparePlayback()
    // One element for every replay: a new one each time is never released on iPhone.
    const el = (playback.current ??= new Audio())
    el.pause()
    el.src = clipUrl
    void el.play().catch(() => {})
  }

  /** Tears down the microphone stream and analysis context and tries again from scratch. */
  const resetMicrophone = () => {
    capture.current.cancel()
    resetMic()
    setMicFails(0)
    void startRecording()
  }

  /** The separate listen, for when the words could not be checked during the recording. */
  const checkWords = async () => {
    attemptAudio.stop()
    player.stop()
    setHeard('listening')
    const job = listenOnce({ phrases })
    listener.current = job
    const { segments, error } = await job.result
    if (alive.current) setHeard({ segments, outcome: error && !segments.length ? 'failed' : 'separate' })
  }

  const status =
    phase === 'recording' ? (step.wordId ? T.listeningWord : T.listening)
      : phase === 'analyzing' ? (canRecognize ? T.checkingBoth : T.checkingTones)
        : heard === 'listening' ? T.listeningWords
          : noSpeech ? T.noSpeech
            : micError ?? (!canRecord ? T.cannotRecord : '')
  // Only a message the learner must SEE shows on screen, in the slot under the microphone (it never pushes the button
  // down); "Listening…" / "Checking…" are for screen readers only (owner, 2026-12: no text between ▶ and the microphone).
  const visibleMsg = phase === 'ready' && !graded ? (noSpeech ? T.noSpeech : micError ?? (!canRecord ? T.cannotRecord : null)) : null

  // "Repeat after me" shows its text once the answer is in (the review), or when the learner asks for it.
  // "Read this sentence aloud" keeps its English for after the answer.
  const answered = phase === 'review' || graded
  const showText = (!hidden && !reading) || (hidden && revealed) || answered
  const kind = step.wordId ? 'word' : hidden ? 'repeat' : reading ? 'read' : 'classic'
  /** The judged attempt's screen (compact, one row of controls); a self-report review keeps the plain layout. */
  const reviewing = phase === 'review' && !graded
  const playRow = (
    <>
      <PlayButton large={!reviewing} busy={clip.playing === 'normal'} onClick={() => clip.replay(false)} label={clip.replays === 0 ? T.listen : T.listenAgain} />
      <PlayButton busy={clip.playing === 'slow'} slow onClick={() => clip.replay(true)} label={T.listenSlowly} />
    </>
  )
  return (
    <div className={`st sl${hidden ? ' sl-hidden' : ''}${reading ? ' sl-read' : ''}${step.wordId ? ' sl-word' : ''}${reviewing ? ' sl-reviewing' : ''}`} data-kind={kind}>
      <Prompt focusRef={focusRef}>{hidden ? S.repeatPrompt : reading ? S.readPrompt : T.prompt}</Prompt>
      <div className="st-stimulus">
        {reading && !answered
          ? (
            <>
              <span className="st-hr st-hr-lg">
                <LiveHanzi hanzi={step.hanzi} lit={lit} />
                {pinyinShown && <Reading pinyin={step.pinyin} />}
              </span>
              <button type="button" className="link sl-pinyin-toggle" aria-pressed={pinyinShown} onClick={() => setPinyinShown((x) => !x)}>
                {pinyinShown ? S.hidePinyin : S.showPinyin}
              </button>
            </>
          )
          : hidden && !answered
          ? (
            <>
              <div className={`ls-bubble${phase === 'recording' ? ' ls-on' : ''}`}>
                <HiddenLine hanzi={step.hanzi} segs={step.segs} lit={lit} revealed={revealed} listening={phase === 'recording'} word={!!step.wordId} />
              </div>
              {revealed
                ? <><Reading pinyin={step.pinyin} /><p className="note small sl-revealed">{S.revealedNote}</p></>
                : (
                  <button type="button" className="link ls-reveal" data-testid="show-text" onClick={() => setRevealed(true)}>
                    {LESSON_STEP.showText} <span className="st-remind-sub">{LESSON_STEP.showTextSub}</span>
                  </button>
                )}
            </>
          )
          : phase === 'recording'
            ? <span className="st-hr st-hr-lg"><LiveHanzi hanzi={step.hanzi} lit={lit} /><Reading pinyin={step.pinyin} /></span>
            // The judged attempt: the characters marked by what was heard stand in for the question's (one display, not two).
            : reviewing && words
              ? <span className="st-hr sl-said"><SpokenChars match={words} marks={score.marks} /><Reading pinyin={step.pinyin} /></span>
              : <HanziReading hanzi={step.hanzi} pinyin={step.pinyin} size={reviewing ? 'md' : 'lg'} />}
        {showText && <p className="st-english"><Mixed text={step.english} /></p>}
      </div>
      {!reviewing && <div className="st-clip-controls sl-listen">{playRow}</div>}

      <p className="sl-status sr-only" role="status" aria-live="polite">{status}</p>

      {((!graded && phase === 'ready' && canRecord && !micError) || phase === 'recording' || phase === 'analyzing') && (
        <div className={`sl-mic${phase === 'recording' ? ' sl-recording' : ''}`}>
          {/* Stays (disabled) while the recording is checked, so it pops where it was instead of vanishing at once. */}
          <MicButton
            className="sl-record"
            listening={phase === 'recording'}
            level={level}
            label={phase === 'recording' ? T.stopRecording : T.record}
            disabled={phase === 'analyzing'}
            onClick={() => void (phase === 'recording' ? stopRecording() : startRecording())}
          />
        </div>
      )}
      {(phase === 'ready' || phase === 'recording') && !graded && (
        <p className="sl-msg note" aria-hidden="true">{visibleMsg}</p>
      )}
      {!graded && phase === 'ready' && canRecord && micError && (
        <button type="button" className="secondary sl-btn" onClick={() => void startRecording()}>{T.micAgain}</button>
      )}
      {!graded && phase === 'ready' && canRecord && micError && micFails >= 2 && (
        <button type="button" className="secondary sl-btn sl-reset-mic" onClick={resetMicrophone}>{T.resetMic}</button>
      )}
      {!graded && phase === 'ready' && <WordCheckNotice quietIfUnsupported />}

      {phase === 'review' && (
        <div className={`sl-review${tier === 'not-quite' ? ' ls-shake' : ''}`} data-tier={tier ?? undefined}>
          <SpeechResult words={words} verdict={verdict} score={score} tier={tier} target={step.hanzi} />
          {learner
            ? (
              <>
                <ToneChart expected={expected} learner={learner} model={null} hints={score.toneHints} verdicts={score.toneVerdicts} />
                {checked.length === 0 && <p className="note small">{T.neutral}</p>}
              </>
            )
            : <p className="note small">{T.unclear}</p>}

          {!graded && measurable && !score.passed && (
            <p className="note small sl-partial">{partial ? (hearts ? T.partial : T.partialPractice) : T.noCredit}</p>
          )}

          {/* The sounds (▶ and 🐢) on their own centred row, then ▶ You / ↺ Try again (owner, 2026-12). */}
          {reviewing && <div className="sl-row sl-sounds">{playRow}</div>}
          <div className="sl-row sl-controls">
            {clipUrl && <button type="button" className="secondary sl-btn" onClick={playMine} aria-label={T.playMine}>{T.you}</button>}
            {!graded && <button type="button" className="secondary sl-btn" onClick={() => void startRecording()}>{T.tryAgain}</button>}
          </div>

          {/* Only when the words could not be checked with the recording (Try again re-checks them otherwise). */}
          {canRecognize && !denied && !graded && (heard === 'listening' || !words) && (
            <div className="sl-recognize">
              {heard === 'listening' && <p className="note small">{T.listeningWords}</p>}
              {heard !== 'listening' && !words && (
                <>
                  <p className="note small">
                    {heard && heard.outcome === 'empty' ? T.empty
                      : heard && heard.outcome === 'separate' ? T.separate
                        : heard && heard.outcome === 'failed' ? T.failed
                          : T.notChecked}
                  </p>
                  <button type="button" className="link" onClick={() => void checkWords()}>{T.checkWords}</button>
                </>
              )}
            </div>
          )}
          <WordCheckNotice />
          {learner && calibration < CALIBRATION_RECORDINGS && (
            <p className="note small sl-calibrating">{T.calibrating(calibration, CALIBRATION_RECORDINGS)}</p>
          )}

          {!graded && measurable && !onPending && (
            <button type="button" className="primary sl-submit" onClick={() => commit({}, true)}>{T.continue}</button>
          )}
        </div>
      )}

      {needSelfReport && (
        <div className="sl-self" role="group" aria-label={T.howDidItGo}>
          <p className="note">{T.selfNote(phase === 'review')}</p>
          <div className="sl-row">
            <button type="button" className="secondary sl-btn" onClick={() => commit({ tonesRight: 0, tonesChecked: 0, recognized: undefined, selfReport: false })}>{T.notYet}</button>
            <button type="button" className="primary sl-btn" onClick={() => commit({ tonesRight: 0, tonesChecked: 0, recognized: undefined, selfReport: true })}>{T.gotIt}</button>
          </div>
        </div>
      )}

      {/* A judged recording moves on with the one Continue / Next (no Skip next to it). */}
      {!graded && onSkip && !(reviewing && measurable) && (
        <button type="button" className="link sl-skip" onClick={onSkip}>{T.skip}</button>
      )}
    </div>
  )
}
