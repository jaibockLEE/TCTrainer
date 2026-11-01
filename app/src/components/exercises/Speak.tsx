import { useEffect, useMemo, useRef, useState } from 'react'
import { Rating } from 'ts-fsrs'
import { playWord, recordingUrl, stopAudio } from '../../lib/audio'
import { preparePlayback } from '../../lib/audioSession'
import { micErrorMessage, resetMic } from '../../lib/mic'
import { gradeSpeaking } from '../../lib/grading'
import { useSettings } from '../../lib/settings'
import { analyzeLearner, analyzeModel, CALIBRATION_RECORDINGS, loadVoiceProfile, type ToneAnalysis } from '../../lib/tones/analyze'
import { expectedSyllables } from '../../lib/tones/classify'
import { Capture, canRecognize, canRecord, leaveSpeaking, listenOnce, probeOnDeviceRecognition, recognitionSupported, type RecognitionOutcome } from '../../lib/voice'
import { biasPhrases, matchSegments, summarize, speechVerdict, type HeardSegment } from '../../lib/speechMatch'
import { writtenForm } from '../../lib/vocab'
import { Reading } from '../Reading'
import { SpeechResult } from '../SpeechResult'
import { ToneChart } from '../ToneChart'
import { AnswerButtons, ContinueButton, NextButton, WordAnswer, type ExerciseProps } from './common'

type Phase = 'ready' | 'recording' | 'review'
type ToneState =
  | { status: 'idle' | 'analyzing' }
  | { status: 'done'; learner: ToneAnalysis | null; model: ToneAnalysis | null }

/**
 * Characters → say it out loud. The student records themselves, sees their
 * pitch drawn over the model voice's with a tone check for each syllable,
 * listens to both. Speech recognition listens during the same recording and
 * marks each character as heard or not. The app grades it from both checks;
 * the student can overrule it, since the checks aren't always right.
 */
export function Speak({ card, word, onGrade }: ExerciseProps) {
  const { toneStrictness } = useSettings()
  const expected = useMemo(() => expectedSyllables(word.pinyin), [word.pinyin])
  const [phase, setPhase] = useState<Phase>('ready')
  const [hint, setHint] = useState(false)
  const [clip, setClip] = useState<string | null>(null)
  const [micError, setMicError] = useState<string | null>(null)
  /** Microphone failures in a row; at two the learner is offered a full reset. */
  const [micFails, setMicFails] = useState(0)
  const [tones, setTones] = useState<ToneState>({ status: 'idle' })
  const [heard, setHeard] = useState<{ segments: HeardSegment[]; outcome: RecognitionOutcome | 'separate' } | 'listening' | null>(null)
  const target = writtenForm(word)
  const phrases = useMemo(() => biasPhrases(target), [target])
  const capture = useRef(new Capture())
  const listener = useRef<{ cancel: () => void } | null>(null)
  const [calibration, setCalibration] = useState(() => loadVoiceProfile()?.recordings ?? 0)
  const [level, setLevel] = useState(0)
  const [noSpeech, setNoSpeech] = useState(false)
  const [attempts, setAttempts] = useState(0)
  /** The student's correction of the app's verdict: true = correct, false = wrong. */
  const [override, setOverride] = useState<boolean | null>(null)
  const clipAudio = useRef<HTMLAudioElement | null>(null)
  const stopping = useRef(false)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    if (canRecognize) void probeOnDeviceRecognition()
    const cap = capture.current
    return () => {
      alive.current = false
      cap.cancel()
      listener.current?.cancel()
      const el = clipAudio.current
      if (el) { el.pause(); el.removeAttribute('src') }
      clipAudio.current = null
      leaveSpeaking()
    }
  }, [])
  useEffect(() => () => { if (clip) URL.revokeObjectURL(clip) }, [clip])

  /** Records until the student stops speaking (or taps Stop). */
  const startRecording = async () => {
    setMicError(null)
    setNoSpeech(false)
    // Silence the model voice and any replay so the microphone doesn't pick them up.
    stopAudio()
    clipAudio.current?.pause()
    stopping.current = false
    try {
      await capture.current.start({
        onLevel: setLevel,
        onSpeechEnd: () => { stopRecording() },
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
      if (!alive.current) return
      setMicError(micErrorMessage(e, 'Could not use the microphone. Check that this site is allowed to use it, or just say the word out loud and tap "Show answer".'))
      setMicFails((n) => n + 1)
      // Never stay on a stale review or recording screen after a failed attempt.
      setPhase('ready')
    }
  }

  const stopRecording = async () => {
    if (stopping.current || !capture.current.recording) return
    stopping.current = true
    setLevel(0)
    try {
      const { blob, url, heard: segments, recognition } = await capture.current.stop()
      if (!alive.current) { URL.revokeObjectURL(url); return }
      setHeard({ segments, outcome: recognition })
      setAttempts((n) => n + 1)
      setOverride(null)
      setClip(url)
      setPhase('review')
      setTones({ status: 'analyzing' })
      playWord(word)
      const modelUrl = await recordingUrl(word).catch(() => null)
      const [learner, model] = await Promise.all([
        analyzeLearner(blob, word.pinyin, toneStrictness).catch(() => null),
        modelUrl ? analyzeModel(modelUrl, word.pinyin).catch(() => null) : Promise.resolve(null),
      ])
      if (!alive.current) return
      setTones({ status: 'done', learner, model })
      setCalibration(loadVoiceProfile()?.recordings ?? 0)
    } catch {
      // The recording could not be finished: back to a usable screen, never stuck on "Stop".
      if (alive.current) { setTones({ status: 'idle' }); setPhase('ready') }
    }
  }

  /** Straight back to recording. */
  const tryAgain = () => {
    setClip(null)
    setHeard(null)
    setOverride(null)
    setTones({ status: 'idle' })
    startRecording()
  }

  const playClip = () => {
    if (!clip) return
    stopAudio()
    preparePlayback()
    // One element for every replay: a new one each time is never released on iPhone.
    const el = (clipAudio.current ??= new Audio())
    el.pause()
    el.src = clip
    void el.play().catch(() => {})
  }

  /** Tears down the microphone stream and analysis context and tries again from scratch. */
  const resetMicrophone = () => {
    capture.current.cancel()
    resetMic()
    setMicFails(0)
    void startRecording()
  }

  /** The separate listen, for when the word could not be checked during the recording. */
  const checkWithRecognition = async () => {
    setHeard('listening')
    const job = listenOnce({ phrases })
    listener.current = job
    const { segments, error } = await job.result
    if (!alive.current) return
    setHeard({ segments, outcome: error && !segments.length ? 'failed' : 'separate' })
  }

  const learner = tones.status === 'done' ? tones.learner : null
  const checked = learner?.syllables.filter((s) => s.correct !== null) ?? []
  const words = useMemo(() => {
    if (!heard || heard === 'listening' || !heard.segments.length) return null
    return matchSegments(target, heard.segments)
  }, [heard, target])
  const tonesRight = checked.filter((s) => s.correct).length
  const verdict = speechVerdict(words ? words.pass : undefined, checked.length ? tonesRight / checked.length : undefined, 1)
  const autoGrade = gradeSpeaking({
    tonesRight,
    tonesChecked: checked.length,
    recognized: words ? words.pass : undefined,
    chars: words ? summarize(words) : undefined,
    attempts,
    usedHint: hint,
  })
  const grade = override === null ? autoGrade : override ? Rating.Good : Rating.Again
  const judgedWrong = autoGrade === Rating.Again
  const checking = tones.status === 'analyzing' || heard === 'listening'
  const gradedSyllables = expected.filter((e) => e.tone !== 5).length

  return (
    <>
      <div className="card">
        <p className="prompt">Say this word out loud</p>
        <div className="card-front compact">
          <div className="hanzi" lang="zh-TW">{word.hanzi}</div>
          {phase !== 'review' && (
            hint ? <Reading pinyin={word.pinyin} className="big" />
              : <button className="link" onClick={() => setHint(true)}>Not sure? Show the pronunciation</button>
          )}
        </div>

        {phase === 'ready' && canRecord && (
          <button className="record" onClick={startRecording} aria-label="Start recording">
            <span className="record-dot" /> Record
          </button>
        )}
        {phase === 'ready' && canRecord && micError && micFails >= 2 && (
          <button className="secondary reset-mic" onClick={resetMicrophone}>Reset microphone</button>
        )}
        {noSpeech && phase === 'ready' && (
          <p className="note">Didn't hear anything. Tap Record and say the word, a little closer to the microphone.</p>
        )}
        {phase === 'recording' && (
          <div className="recording-panel">
            <p className="note listening">Listening… it stops by itself when you finish.</p>
            <div className="mic-level" aria-hidden="true"><span style={{ width: `${Math.round(level * 100)}%` }} /></div>
            <button className="record recording" onClick={stopRecording} aria-label="Stop recording">
              <span className="record-dot" /> Stop
            </button>
          </div>
        )}
        {micError && <p className="note">{micError}</p>}
        {!canRecord && phase === 'ready' && <p className="note">This browser can't record audio. Say the word out loud, then show the answer.</p>}

        {phase === 'review' && (
          <>
            <WordAnswer word={word} showHanzi={false} showPlay={false} />

            {clip && tones.status === 'analyzing' && <p className="note">Checking your tones…</p>}
            {tones.status === 'done' && (
              tones.learner ? (
                <>
                  <ToneChart expected={expected} learner={tones.learner} model={tones.model} />
                  {gradedSyllables === 0 && <p className="note">Neutral-tone words aren't tone-checked. Compare by ear.</p>}
                  {calibration < CALIBRATION_RECORDINGS && (
                    <p className="note small">
                      Getting to know your voice ({calibration}/{CALIBRATION_RECORDINGS} recordings). High and low tones get more accurate after a few more.
                    </p>
                  )}
                </>
              ) : (
                <p className="note">Couldn't hear a clear voice in that recording. Try again a little louder, closer to the microphone.</p>
              )
            )}

            <div className="compare">
              <button className="secondary" onClick={() => playWord(word)}>▶ Model</button>
              {clip && <button className="secondary" onClick={playClip}>▶ You</button>}
              <button className="secondary" onClick={tryAgain}>↺ Try again</button>
            </div>

            {words && <SpeechResult words={words} verdict={{ ...verdict, message: words.pass ? 'The word came through.' : 'The word was not recognised. Try again, speaking a bit slower.' }} />}
            {canRecognize && (
              <div className="recognize">
                {heard === 'listening' && <p className="note">Listening... say the word now.</p>}
                {heard !== 'listening' && !words && (
                  <>
                    {heard && <p className="note small">{heard.outcome === 'separate' ? 'No words were recognised that time.' : 'The word was not checked while you were recording.'}</p>}
                    <button className="link" onClick={checkWithRecognition}>Check the word with speech recognition</button>
                  </>
                )}
                {heard !== 'listening' && words && !words.pass && (
                  <button className="link" onClick={checkWithRecognition}>Check again by saying the word once more</button>
                )}
                <p className="note small">Speech recognition is done by your browser's online service.</p>
              </div>
            )}
            {!canRecognize && recognitionSupported() && <p className="note small">Word checking is off (see Settings, Tone checking). Your tones are checked from the recording.</p>}
            {!canRecognize && !recognitionSupported() && <p className="note small">Words can't be checked in this browser. Your tones are checked from the recording.</p>}
            {autoGrade !== undefined && (
              <p className="note">The tone check is a guide. If it got you wrong, correct it below.</p>
            )}
          </>
        )}
      </div>
      {phase === 'review' && (checking || autoGrade !== undefined
        ? (
          <NextButton card={card} grade={checking ? undefined : grade} onGrade={onGrade}>
            {!checking && (
              override === null
                ? <button className="link correction" onClick={() => setOverride(judgedWrong)}>
                    {judgedWrong ? 'I said it right: count it as correct' : 'I got it wrong: count it as wrong'}
                  </button>
                : <p className="correction-note">
                    Counted as {override ? 'correct' : 'wrong'}.{' '}
                    <button className="link" onClick={() => setOverride(null)}>Undo</button>
                  </p>
            )}
          </NextButton>
        )
        // Nothing to judge (no recording, or neutral tones only): only the student knows.
        : <AnswerButtons question="Did you say it right?" no="Not quite" yes="Yes" onAnswer={(yes) => onGrade(yes ? Rating.Good : Rating.Again)} />)}
      {phase === 'ready' && <ContinueButton onClick={() => { setPhase('review'); playWord(word) }} label="Show answer" />}
    </>
  )
}
