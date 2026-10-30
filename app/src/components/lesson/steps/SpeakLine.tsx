// speak-line: hear the line (replay + slow), say it, get a tone check. Coach, not gate.
// Records with the same Recorder / analyzeLearner / recognizeOnce pipeline as exercises/Speak.tsx.
// Response: SpeakResponse. When nothing can be measured (no mic, denied, no clear voice, neutral
// tones only, no recognition) the student answers "Got it" / "Not yet" and that is sent as selfReport.
// A visible Skip is shown when the host passes `onSkip` (maps to the runner's SKIP action).
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '../../../lib/settings'
import type { ExerciseStep } from '../../../lib/lesson/steps'
import type { SpeakResponse } from '../../../lib/lesson/grade'
import { analyzeLearner, CALIBRATION_RECORDINGS, loadVoiceProfile, type ToneAnalysis } from '../../../lib/tones/analyze'
import { expectedSyllables } from '../../../lib/tones/classify'
import { canRecognize, canRecord, heardMatches, recognizeOnce, Recorder } from '../../../lib/voice'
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
  const line = findLine(lesson, step.lineId)
  const elapsed = useStopwatch()
  const focusRef = usePromptFocus()
  const clip = useClip(player, step.audio ?? line?.audio, step.tts ?? line?.tts ?? step.hanzi, autoPlay)
  const expected = useMemo(() => expectedSyllables(step.pinyin), [step.pinyin])

  const [phase, setPhase] = useState<Phase>('ready')
  const [level, setLevel] = useState(0)
  const [micError, setMicError] = useState<string | null>(null)
  const [noSpeech, setNoSpeech] = useState(false)
  const [attempts, setAttempts] = useState(0)
  const [learner, setLearner] = useState<ToneAnalysis | null>(null)
  const [heard, setHeard] = useState<{ text: string[]; ok: boolean } | 'listening' | null>(null)
  const [clipUrl, setClipUrl] = useState<string | null>(null)
  const [calibration, setCalibration] = useState(() => loadVoiceProfile()?.recordings ?? 0)

  const recorder = useRef(new Recorder())
  const listener = useRef<{ cancel: () => void } | null>(null)
  const playback = useRef<HTMLAudioElement | null>(null)
  const stopping = useRef(false)
  const alive = useRef(true)
  const sent = useRef(false)

  useEffect(() => {
    alive.current = true
    const rec = recorder.current
    return () => {
      alive.current = false
      rec.cancel()
      listener.current?.cancel()
      playback.current?.pause()
    }
  }, [])
  useEffect(() => () => { if (clipUrl) URL.revokeObjectURL(clipUrl) }, [clipUrl])

  const graded = feedback !== null
  const checked = learner?.syllables.filter((s) => s.correct !== null) ?? []
  const tonesRight = checked.filter((s) => s.correct).length
  const recognized = heard && heard !== 'listening' && heard.text.length ? heard.ok : undefined
  const measurable = checked.length > 0 || recognized !== undefined
  const micUnavailable = !canRecord || micError !== null
  const needSelfReport = !graded && (micUnavailable || (phase === 'review' && !measurable)) && !(phase === 'recording' || phase === 'analyzing')

  const commit = (extra: Partial<SpeakResponse>) => {
    if (sent.current || graded) return
    sent.current = true
    const response: SpeakResponse = { tonesRight, tonesChecked: checked.length, recognized, attempts, usedHint: false, ...extra }
    onAnswer(response, { ms: elapsed(), hintsUsed: 0 })
  }

  const stopRecording = async () => {
    if (stopping.current || !recorder.current.recording) return
    stopping.current = true
    setLevel(0)
    setPhase('analyzing')
    try {
      const { blob, url } = await recorder.current.stop()
      if (!alive.current) { URL.revokeObjectURL(url); return }
      setAttempts((n) => n + 1)
      setClipUrl(url)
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
      await recorder.current.start({
        onLevel: setLevel,
        onSpeechEnd: () => { void stopRecording() },
        onNoSpeech: () => {
          recorder.current.cancel()
          setLevel(0)
          setNoSpeech(true)
          setPhase('ready')
        },
      })
      if (alive.current) setPhase('recording')
      else recorder.current.cancel()
    } catch {
      setMicError('Could not use the microphone. Check that this site is allowed to use it, or say the line out loud and tell us how it went.')
      setPhase('ready')
    }
  }

  const playMine = () => {
    if (!clipUrl) return
    player.stop()
    playback.current?.pause()
    playback.current = new Audio(clipUrl)
    void playback.current.play().catch(() => {})
  }

  const checkWords = async () => {
    setHeard('listening')
    const job = recognizeOnce()
    listener.current = job
    try {
      const text = await job.result
      if (alive.current) setHeard({ text, ok: heardMatches(text, step.hanzi) })
    } catch {
      if (alive.current) setHeard({ text: [], ok: false })
    }
  }

  const status =
    phase === 'recording' ? 'Listening. It stops by itself when you finish.'
      : phase === 'analyzing' ? 'Checking your tones.'
        : heard === 'listening' ? 'Listening for the words. Say the line now.'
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

          {canRecognize && !graded && (
            <div className="sl-recognize">
              {heard === null && <button type="button" className="link" onClick={() => void checkWords()}>Check the words with speech recognition</button>}
              {heard && heard !== 'listening' && (
                <p className={`verdict ${heard.ok ? 'right' : 'wrong'}`}>
                  {heard.text.length
                    ? <>Heard: <span lang="zh-TW">{heard.text[0]}</span> {heard.ok ? '✓' : '✗'}</>
                    : 'Did not catch that.'}{' '}
                  <button type="button" className="link" onClick={() => void checkWords()}>Again</button>
                </p>
              )}
              <p className="note small">Speech recognition is done by your browser's online service.</p>
            </div>
          )}

          {!graded && measurable && (
            <button type="button" className="primary sl-submit" onClick={() => commit({})}>Done</button>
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
