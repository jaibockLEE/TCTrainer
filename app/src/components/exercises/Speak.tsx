import { useEffect, useMemo, useRef, useState } from 'react'
import { Rating } from 'ts-fsrs'
import { playWord, recordingUrl, stopAudio } from '../../lib/audio'
import { gradeSpeaking } from '../../lib/grading'
import { useSettings } from '../../lib/settings'
import { analyzeLearner, analyzeModel, CALIBRATION_RECORDINGS, loadVoiceProfile, type ToneAnalysis } from '../../lib/tones/analyze'
import { expectedSyllables } from '../../lib/tones/classify'
import { canRecognize, canRecord, heardMatches, recognizeOnce, Recorder } from '../../lib/voice'
import { writtenForm } from '../../lib/vocab'
import { Reading } from '../Reading'
import { ToneChart } from '../ToneChart'
import { AnswerButtons, ContinueButton, NextButton, WordAnswer, type ExerciseProps } from './common'

type Phase = 'ready' | 'recording' | 'review'
type ToneState =
  | { status: 'idle' | 'analyzing' }
  | { status: 'done'; learner: ToneAnalysis | null; model: ToneAnalysis | null }

/**
 * Characters → say it out loud. The student records themselves, sees their
 * pitch drawn over the model voice's with a tone check for each syllable,
 * listens to both. The app grades it from the tone check; the student can
 * overrule it, since the check isn't always right.
 */
export function Speak({ card, word, onGrade }: ExerciseProps) {
  const { toneStrictness } = useSettings()
  const expected = useMemo(() => expectedSyllables(word.pinyin), [word.pinyin])
  const [phase, setPhase] = useState<Phase>('ready')
  const [hint, setHint] = useState(false)
  const [clip, setClip] = useState<string | null>(null)
  const [micError, setMicError] = useState<string | null>(null)
  const [tones, setTones] = useState<ToneState>({ status: 'idle' })
  const [heard, setHeard] = useState<{ text: string[]; ok: boolean } | 'listening' | null>(null)
  const recorder = useRef(new Recorder())
  const listener = useRef<{ cancel: () => void } | null>(null)
  const [calibration, setCalibration] = useState(() => loadVoiceProfile()?.recordings ?? 0)
  const [level, setLevel] = useState(0)
  const [noSpeech, setNoSpeech] = useState(false)
  const [attempts, setAttempts] = useState(0)
  /** The student's correction of the app's verdict: true = correct, false = wrong. */
  const [override, setOverride] = useState<boolean | null>(null)
  const clipAudio = useRef<HTMLAudioElement | null>(null)
  const stopping = useRef(false)

  useEffect(() => () => {
    recorder.current.cancel()
    listener.current?.cancel()
    clipAudio.current?.pause()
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
      await recorder.current.start({
        onLevel: setLevel,
        onSpeechEnd: () => { stopRecording() },
        onNoSpeech: () => {
          recorder.current.cancel()
          setLevel(0)
          setNoSpeech(true)
          setPhase('ready')
        },
      })
      setPhase('recording')
    } catch {
      setMicError('Could not use the microphone. Check that this site is allowed to use it, or just say the word out loud and tap "Show answer".')
    }
  }

  const stopRecording = async () => {
    if (stopping.current || !recorder.current.recording) return
    stopping.current = true
    setLevel(0)
    const { blob, url } = await recorder.current.stop()
    setAttempts((n) => n + 1)
    setOverride(null)
    setClip(url)
    setPhase('review')
    setTones({ status: 'analyzing' })
    playWord(word)
    const modelUrl = await recordingUrl(word)
    const [learner, model] = await Promise.all([
      analyzeLearner(blob, word.pinyin, toneStrictness).catch(() => null),
      modelUrl ? analyzeModel(modelUrl, word.pinyin) : Promise.resolve(null),
    ])
    setTones({ status: 'done', learner, model })
    setCalibration(loadVoiceProfile()?.recordings ?? 0)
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
    clipAudio.current?.pause()
    clipAudio.current = new Audio(clip)
    clipAudio.current.play()
  }

  const checkWithRecognition = async () => {
    setHeard('listening')
    const job = recognizeOnce()
    listener.current = job
    try {
      const text = await job.result
      setHeard({ text, ok: heardMatches(text, writtenForm(word)) })
    } catch {
      setHeard({ text: [], ok: false })
    }
  }

  const learner = tones.status === 'done' ? tones.learner : null
  const checked = learner?.syllables.filter((s) => s.correct !== null) ?? []
  const recognized = heard && heard !== 'listening' ? heard.ok : undefined
  const autoGrade = gradeSpeaking({
    tonesRight: checked.filter((s) => s.correct).length,
    tonesChecked: checked.length,
    recognized,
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

            {canRecognize && (
              <div className="recognize">
                {heard === null && (
                  <button className="link" onClick={checkWithRecognition}>Check the word with speech recognition</button>
                )}
                {heard === 'listening' && <p className="note">Listening… say the word now.</p>}
                {heard && heard !== 'listening' && (
                  <p className={`verdict ${heard.ok ? 'right' : 'wrong'}`}>
                    {heard.text.length
                      ? <>Heard: <span lang="zh-TW">{heard.text[0]}</span> {heard.ok ? '✓' : '✗'}</>
                      : 'Didn\'t catch that.'}
                    {' '}
                    <button className="link" onClick={checkWithRecognition}>Again</button>
                  </p>
                )}
                <p className="note small">Speech recognition is done by your browser's online service.</p>
              </div>
            )}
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
