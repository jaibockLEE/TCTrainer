// speak-line: hear the line (replay + slow), say it, get a tone check. Coach, not gate.
// ONE utterance feeds both checks: the tones come from our pitch analysis of the recording, the
// characters from the browser's speech recognition, which listens at the same time (voice.ts
// Capture). Where recognition cannot share the microphone the recording is kept and the learner
// can run a separate "check the words" listen. Same pipeline as exercises/Speak.tsx.
// Response: SpeakResponse. When nothing can be measured (no mic, denied, no clear voice, neutral
// tones only, no recognition) the student answers "Got it" / "Not yet" and that is sent as selfReport.
// A visible Skip is shown when the host passes `onSkip` (maps to the runner's SKIP action).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '../../../lib/settings'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import { SENTENCE_TONE_PASS, type SpeakResponse } from '../../../lib/lesson/grade'
import { speechScoreFor } from '../../../lib/speech/adapt'
import { isPartial } from '../../../lib/speech/score'
import { biasPhrases, matchSegments, speechVerdict, summarize, type HeardSegment } from '../../../lib/speechMatch'
import { analyzeLearner, CALIBRATION_RECORDINGS, loadVoiceProfile, type ToneAnalysis } from '../../../lib/tones/analyze'
import { expectedSyllables } from '../../../lib/tones/classify'
import { preparePlayback } from '../../../lib/audioSession'
import { micErrorMessage, resetMic } from '../../../lib/mic'
import { Capture, canRecognize, canRecord, leaveSpeaking, listenOnce, probeOnDeviceRecognition, type RecognitionOutcome } from '../../../lib/voice'
import { SpeechResult } from '../../SpeechResult'
import { WordCheckNotice } from '../../WordCheckNotice'
import { useSpeechDenied } from '../../../lib/wordCheck'
import { ToneChart } from '../../ToneChart'
import {
  findLine, HanziReading, Mixed, PlayButton, Prompt, useClip, useStopwatch, usePromptFocus, type StepProps,
} from './common'
import './speak.css'

type Step = Extract<ExerciseStep, { type: 'speak-line' }>

export interface SpeakLineProps extends StepProps<Step> {
  /** Host maps this to the runner's SKIP action. Renders the visible Skip button when given. */
  onSkip?: () => void
}

type Phase = 'ready' | 'recording' | 'analyzing' | 'review'

export function SpeakLine({ step, lesson, player, onAnswer, feedback, autoPlay = true, onSkip }: SpeakLineProps) {
  const { toneStrictness } = useSettings()
  const denied = useSpeechDenied()
  const line = findLine(lesson, step.lineId)
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  const clip = useClip(player, step.audio ?? line?.audio, step.tts ?? line?.tts ?? step.hanzi, autoPlay)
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

  const capture = useRef(new Capture())
  const listener = useRef<{ cancel: () => void } | null>(null)
  const playback = useRef<HTMLAudioElement | null>(null)
  const stopping = useRef(false)
  const alive = useRef(true)
  const sent = useRef(false)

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
  const measurable = score.used !== 'none'
  const partial = measurable && isPartial(score.score)
  const micUnavailable = !canRecord || micError !== null
  const needSelfReport = !graded && (micUnavailable || (phase === 'review' && !measurable)) && !(phase === 'recording' || phase === 'analyzing')

  const commit = (extra: Partial<SpeakResponse>) => {
    if (sent.current || graded) return
    sent.current = true
    const response: SpeakResponse = {
      tonesRight, tonesChecked: checked.length, recognized, ...(words ? { chars: summarize(words) } : {}),
      ...(measurable ? { score: score.score } : {}), attempts, usedHint: false, ...extra,
    }
    onAnswer(response, { ms: elapsed(), hintsUsed: 0 })
  }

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
      }, { recognize: canRecognize, phrases })
      if (alive.current) { setMicFails(0); setPhase('recording') }
      else capture.current.cancel()
    } catch (e) {
      setMicError(micErrorMessage(e, 'Could not use the microphone. Check that this site is allowed to use it, or say the line out loud and tell us how it went.'))
      setMicFails((n) => n + 1)
      setPhase('ready')
    }
  }

  const playMine = () => {
    if (!clipUrl) return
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
    setHeard('listening')
    const job = listenOnce({ phrases })
    listener.current = job
    const { segments, error } = await job.result
    if (alive.current) setHeard({ segments, outcome: error && !segments.length ? 'failed' : 'separate' })
  }

  const status =
    phase === 'recording' ? 'Listening. Say the whole line. It stops by itself when you finish.'
      : phase === 'analyzing' ? (canRecognize ? 'Checking your tones and words.' : 'Checking your tones.')
        : heard === 'listening' ? 'Listening for the words. Say the whole line now.'
          : noSpeech ? 'Did not hear anything. Tap Record and try again, closer to the microphone.'
            : micError ?? (!canRecord ? 'This browser cannot record audio.' : '')

  return (
    <div className="st sl">
      <Prompt focusRef={focusRef}>Listen to the line, then say it out loud</Prompt>
      <div className="st-stimulus">
        <HanziReading hanzi={step.hanzi} pinyin={step.pinyin} size="lg" />
        <p className="st-english"><Mixed text={step.english} /></p>
      </div>
      <div className="st-clip-controls sl-listen">
        <PlayButton large busy={clip.playing === 'normal'} onClick={() => clip.replay(false)} label={clip.replays === 0 ? 'Listen to the line' : 'Listen to the line again'} />
        <PlayButton busy={clip.playing === 'slow'} slow onClick={() => clip.replay(true)} label="Listen to the line slowly" />
      </div>

      <p className="sl-status note" role="status" aria-live="polite">{status}</p>

      {!graded && phase === 'ready' && canRecord && !micError && (
        <button type="button" className="record sl-record" aria-label={attempts ? 'Start recording again' : 'Start recording your voice'} onClick={() => void startRecording()}>
          <span className="record-dot" aria-hidden="true" /> {attempts ? 'Record again' : 'Record'}
        </button>
      )}
      {!graded && phase === 'ready' && canRecord && micError && (
        <button type="button" className="secondary sl-btn" onClick={() => void startRecording()}>Try the microphone again</button>
      )}
      {!graded && phase === 'ready' && canRecord && micError && micFails >= 2 && (
        <button type="button" className="secondary sl-btn sl-reset-mic" onClick={resetMicrophone}>Reset microphone</button>
      )}
      {!graded && phase === 'ready' && <WordCheckNotice quietIfUnsupported />}
      {phase === 'recording' && (
        <div className="sl-recording">
          <div className="mic-level" aria-hidden="true"><span style={{ width: `${Math.round(level * 100)}%` }} /></div>
          <button type="button" className="record recording sl-record" aria-label="Stop recording" onClick={() => void stopRecording()}>
            <span className="record-dot" aria-hidden="true" /> Stop
          </button>
        </div>
      )}

      {phase === 'review' && (
        <div className="sl-review">
          {learner
            ? (
              <>
                <ToneChart expected={expected} learner={learner} model={null} />
                {checked.length === 0 && <p className="note">Neutral tones are not tone-checked. Compare by ear.</p>}
                {calibration < CALIBRATION_RECORDINGS && (
                  <p className="note small">Getting to know your voice ({calibration}/{CALIBRATION_RECORDINGS} recordings). Tone checks get more accurate after a few more.</p>
                )}
              </>
            )
            : <p className="note">Could not hear a clear voice in that recording. Try again a little louder.</p>}

          <div className="sl-row">
            {clipUrl && <button type="button" className="secondary sl-btn" onClick={playMine} aria-label="Play your recording">▶ You</button>}
            {!graded && <button type="button" className="secondary sl-btn" onClick={() => void startRecording()}>↺ Try again</button>}
          </div>

          <SpeechResult words={words} verdict={verdict} score={score} />

          {canRecognize && !denied && !graded && (
            <div className="sl-recognize">
              {heard === 'listening' && <p className="note">Listening for the words. Say the whole line now.</p>}
              {heard !== 'listening' && !words && (
                <>
                  <p className="note small">
                    {heard && heard.outcome === 'empty' ? 'No words came through that time.'
                      : heard && heard.outcome === 'separate' ? 'No words were recognised that time.'
                        : heard && heard.outcome === 'failed' ? 'Your browser could not listen for the words while recording.'
                          : 'The words were not checked while you were recording.'}
                  </p>
                  <button type="button" className="link" onClick={() => void checkWords()}>Check the words with speech recognition</button>
                </>
              )}
              {heard !== 'listening' && words && !words.pass && (
                <button type="button" className="link" onClick={() => void checkWords()}>Check the words again by saying the line once more</button>
              )}
              <p className="note small">Speech recognition is done by your browser's online service.</p>
            </div>
          )}
          <WordCheckNotice />

          {!graded && measurable && !score.passed && (
            <p className="note small sl-partial">
              {partial
                ? 'Try again for a full pass, or keep going: this counts as partial credit and costs no heart.'
                : 'No credit for this one yet. Try again, or keep going.'}
            </p>
          )}
          {!graded && measurable && (
            <button type="button" className="primary sl-submit" onClick={() => commit({})}>{score.passed ? 'Done' : 'Keep going'}</button>
          )}
        </div>
      )}

      {needSelfReport && (
        <div className="sl-self" role="group" aria-label="How did it go?">
          <p className="note">{phase === 'review' ? 'Nothing could be measured.' : 'Say the line out loud.'} How did it go?</p>
          <div className="sl-row">
            <button type="button" className="secondary sl-btn" onClick={() => commit({ tonesRight: 0, tonesChecked: 0, recognized: undefined, selfReport: false })}>Not yet</button>
            <button type="button" className="primary sl-btn" onClick={() => commit({ tonesRight: 0, tonesChecked: 0, recognized: undefined, selfReport: true })}>Got it</button>
          </div>
        </div>
      )}

      {!graded && onSkip && (
        <button type="button" className="link sl-skip" onClick={onSkip}>Skip this one</button>
      )}
    </div>
  )
}
