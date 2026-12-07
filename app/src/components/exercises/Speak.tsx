import { useEffect, useMemo, useRef, useState } from 'react'
import { Rating, type Grade } from 'ts-fsrs'
import { playWord, recordingUrl, stopAudio } from '../../lib/audio'
import { preparePlayback } from '../../lib/audioSession'
import { micErrorMessage, resetMic } from '../../lib/mic'
import { useSettings } from '../../lib/settings'
import { analyzeLearner, analyzeModel, CALIBRATION_RECORDINGS, loadVoiceProfile, type ToneAnalysis } from '../../lib/tones/analyze'
import { expectedSyllables } from '../../lib/tones/classify'
import { Capture, canRecognize, canRecord, leaveSpeaking, listenOnce, probeOnDeviceRecognition, type RecognitionOutcome } from '../../lib/voice'
import { biasPhrases, matchSegments, speechVerdict, type HeardSegment } from '../../lib/speechMatch'
import { speechScoreFor } from '../../lib/speech/adapt'
import { capRating, isPartial, ratingFor, speechTier, type SpeakRating } from '../../lib/speech/score'
import { LiveMatcher } from '../../lib/speech/live'
import { LiveHanzi, TierBadge } from '../LiveSpeech'
import { MicButton } from '../MicButton'
import { useAttemptAudio } from '../../lib/speech/attemptAudio'
import { writtenForm } from '../../lib/vocab'
import { Reading } from '../Reading'
import { SpeechResult } from '../SpeechResult'
import { WordCheckNotice } from '../WordCheckNotice'
import { useSpeechDenied } from '../../lib/wordCheck'
import { ToneChart } from '../ToneChart'
import { AnswerButtons, ContinueButton, NextButton, useVerdictSound, WordAnswer, type ExerciseProps } from './common'
import { tr } from '../../lib/i18n'
import { STUDY } from '../../lib/l10n/study'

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
  const denied = useSpeechDenied()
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
  /** Characters heard so far while recording (live, from interim results). */
  const [lit, setLit] = useState<ReadonlySet<number>>(() => new Set())
  const matcher = useMemo(() => new LiveMatcher(target), [target])
  const [attempts, setAttempts] = useState(0)
  /** The student's correction of the app's verdict: true = correct, false = wrong. */
  const [override, setOverride] = useState<boolean | null>(null)
  const clipAudio = useRef<HTMLAudioElement | null>(null)
  const stopping = useRef(false)
  const alive = useRef(true)
  /** The word after every recording (lib/speech/attemptAudio.ts); stopped before the microphone opens and on Next. */
  const attemptAudio = useAttemptAudio(stopAudio)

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
    // Silence the model voice, a pending or playing word and any replay so the microphone doesn't pick them up.
    attemptAudio.stop()
    stopAudio()
    clipAudio.current?.pause()
    stopping.current = false
    matcher.reset()
    setLit(new Set())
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
      }, { recognize: canRecognize, phrases, onUpdate: (segs) => { if (alive.current) setLit(new Set(matcher.update(segs))) } })
      if (alive.current) { setMicFails(0); setPhase('recording') }
      else capture.current.cancel()
    } catch (e) {
      if (!alive.current) return
      setMicError(micErrorMessage(e, tr('Could not use the microphone. Check that this site is allowed to use it, or just say the word out loud and tap "Show answer".', '無法使用麥克風。請確認這個網站可以使用麥克風，或直接把字念出來，再點「顯示答案」。')))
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
    attemptAudio.stop()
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
    attemptAudio.stop()
    stopAudio()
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
  // Words (60%) and tones (40%) become one score; its rating replaces the old all-or-nothing rule (lib/speech/score.ts).
  const model = tones.status === 'done' ? tones.model : null
  // The model voice's own pitch helps decide close tone calls (lib/speech/adapt.ts toneCalls).
  const score = useMemo(() => speechScoreFor(expected, words, learner, { model }), [expected, words, learner, model])
  const tier = score.used === 'none' ? null : speechTier(score)
  const RATINGS: Record<SpeakRating, Grade> = { again: Rating.Again, hard: Rating.Hard, good: Rating.Good }
  // Undefined when nothing could be measured (the learner says how it went). A hint or a second recording lowers Good to Hard, as before.
  const autoGrade: Grade | undefined = score.used === 'none' ? undefined : RATINGS[capRating(ratingFor(score.score), { usedHint: hint, attempts })]
  const grade = override === null ? autoGrade : override ? Rating.Good : Rating.Again
  /** Below the pass mark but earning partial credit: scheduled as Hard, not mastery evidence. */
  const partial = override === null && score.used !== 'none' && isPartial(score.score)
  const give = (g: Grade) => onGrade(g, partial ? { partialCredit: true } : undefined)
  const judgedWrong = autoGrade === Rating.Again
  const checking = tones.status === 'analyzing' || heard === 'listening'
  // The verdict sound when the app's grade is known. Partial credit is not a pass: the soft "not quite" (as the lesson's
  // partial-credit sheet), never silence, so every checked recording is answered by a sound.
  useVerdictSound(checking ? undefined : grade, partial ? 'wrong' : undefined)
  // Then the model word after every recording that is NOT a pass ("Try again" too): after the verdict sound when the app
  // could judge it, after a short beat when only the learner can say how it went. A pass plays only the right sound. Next stops it.
  const saidFor = useRef(0)
  const passed = score.used !== 'none' && score.passed
  useEffect(() => {
    if (phase !== 'review' || !clip || checking || saidFor.current === attempts) return
    saidFor.current = attempts
    attemptAudio.after(() => { void playWord(word)?.catch?.(() => {}) }, { sfx: autoGrade !== undefined, correct: passed })
  }, [phase, clip, checking, attempts, autoGrade, attemptAudio, word, passed])
  const gradedSyllables = expected.filter((e) => e.tone !== 5).length
  /** What the learner must see while not recording (no voice heard, the microphone blocked, no recording here). */
  const noticeText = micError
    ?? (noSpeech ? tr("Didn't hear anything. Tap Record and say the word, a little closer to the microphone.", '沒有聽到聲音。點「錄音」再念一次，離麥克風近一點。')
      : !canRecord ? tr("This browser can't record audio. Say the word out loud, then show the answer.", '這個瀏覽器不能錄音。把字念出來，再看答案。') : null)

  return (
    <>
      <div className="card">
        <p className="prompt">{tr('Say this word out loud', '把這個字念出來')}</p>
        <div className="card-front compact">
          {phase === 'recording' ? <div className="hanzi"><LiveHanzi hanzi={target} lit={lit} /></div> : <div className="hanzi" lang="zh-TW">{word.hanzi}</div>}
          {phase !== 'review' && (
            hint ? <Reading pinyin={word.pinyin} className="big" />
              : <button className="link" onClick={() => setHint(true)}>{tr('Not sure? Show the pronunciation', '不確定嗎？顯示發音')}</button>
          )}
        </div>

        {/* One microphone in the same place idle and listening; nothing appears between the word and it (owner, 2026-12).
            "Listening…" is for screen readers; what the learner must see shows in the slot under it. */}
        {(phase === 'ready' || phase === 'recording') && canRecord && (
          <MicButton
            className="speak-mic"
            listening={phase === 'recording'}
            level={level}
            label={phase === 'recording' ? tr('Stop recording', '停止錄音') : tr('Record', '錄音')}
            onClick={() => void (phase === 'recording' ? stopRecording() : startRecording())}
          />
        )}
        <p className="sr-only speak-status" role="status" aria-live="polite">
          {phase === 'recording' ? tr('Listening… it stops by itself when you finish.', '正在聽…你說完就會自動停止。') : phase === 'ready' ? (noticeText ?? '') : ''}
        </p>
        {phase !== 'review' && <p className="note speak-msg" aria-hidden="true">{phase === 'ready' ? noticeText : null}</p>}
        {phase === 'ready' && canRecord && micError && micFails >= 2 && (
          <button className="secondary reset-mic" onClick={resetMicrophone}>{tr('Reset microphone', '重設麥克風')}</button>
        )}
        {phase === 'ready' && <WordCheckNotice quietIfUnsupported />}

        {phase === 'review' && (
          <>
            <WordAnswer word={word} showHanzi={false} showPlay={false} />

            {clip && tones.status === 'analyzing' && <p className="note">{tr('Checking your tones…', '正在檢查你的聲調…')}</p>}
            {tones.status === 'done' && (
              tones.learner ? (
                <>
                  <ToneChart expected={expected} learner={tones.learner} model={tones.model} hints={score.toneHints} />
                  {gradedSyllables === 0 && <p className="note">{tr("Neutral-tone words aren't tone-checked. Compare by ear.", '輕聲的字不檢查聲調，請用耳朵比較。')}</p>}
                  {calibration < CALIBRATION_RECORDINGS && (
                    <p className="note small">
                      {tr(`Getting to know your voice (${calibration}/${CALIBRATION_RECORDINGS} recordings). High and low tones get more accurate after a few more.`,
                        `正在認識你的聲音（${calibration}/${CALIBRATION_RECORDINGS} 次錄音）。多錄幾次後，高音和低音會更準。`)}
                    </p>
                  )}
                </>
              ) : (
                <p className="note">{tr("Couldn't hear a clear voice in that recording. Try again a little louder, closer to the microphone.", '這次錄音聽不清楚。請再試一次，大聲一點，離麥克風近一點。')}</p>
              )
            )}

            <div className="compare">
              <button className="secondary" onClick={() => playWord(word)}>{tr('▶ Model', '▶ 示範')}</button>
              {clip && <button className="secondary" onClick={playClip}>{tr('▶ You', '▶ 你的')}</button>}
              <button className="secondary" onClick={tryAgain}>{tr('↺ Try again', '↺ 再試一次')}</button>
            </div>

            {!checking && <TierBadge tier={tier} />}
            {words && <SpeechResult words={words} verdict={{ ...verdict, message: words.pass ? tr('The word came through.', '聽得出這個字。') : tr('The word was not recognised. Try again, speaking a bit slower.', '沒有認出這個字。請再試一次，說慢一點。') }} score={score} />}
            {!words && score.used === 'tones' && <SpeechResult words={null} verdict={verdict} score={score} />}
            {canRecognize && !denied && (
              <div className="recognize">
                {heard === 'listening' && <p className="note">{tr('Listening... say the word now.', '正在聽…現在把字念出來。')}</p>}
                {heard !== 'listening' && !words && (
                  <>
                    {heard && <p className="note small">{heard.outcome === 'separate' ? tr('No words were recognised that time.', '這次沒有認出任何字。') : tr('The word was not checked while you were recording.', '錄音的時候沒有檢查這個字。')}</p>}
                    <button className="link" onClick={checkWithRecognition}>{tr('Check the word with speech recognition', '用語音辨識檢查這個字')}</button>
                  </>
                )}
                {heard !== 'listening' && words && !words.pass && (
                  <button className="link" onClick={checkWithRecognition}>{tr('Check again by saying the word once more', '再念一次，重新檢查')}</button>
                )}
                <p className="note small">{tr("Speech recognition is done by your browser's online service.", '語音辨識是由瀏覽器的線上服務完成的。')}</p>
              </div>
            )}
            <WordCheckNotice />
            {autoGrade !== undefined && (
              <p className="note">{tr('The tone check is a guide. If it got you wrong, correct it below.', '聲調檢查只是參考。如果判斷錯了，可以在下面更正。')}</p>
            )}
          </>
        )}
      </div>
      {phase === 'review' && (checking || autoGrade !== undefined
        ? (
          <NextButton card={card} grade={checking ? undefined : grade} onGrade={give} label={partial ? tr('Keep going →', '繼續 →') : STUDY.next}>
            {!checking && partial && (
              <p className="note small">{tr('Try again for a full pass, or keep going: this counts as partial credit.', '再試一次可以完全通過，或繼續下去：這次算部分分數。')}</p>
            )}
            {!checking && (
              override === null
                ? <button className="link correction" onClick={() => setOverride(judgedWrong)}>
                    {judgedWrong ? tr('I said it right: count it as correct', '我念對了：算我答對') : tr('I got it wrong: count it as wrong', '我念錯了：算我答錯')}
                  </button>
                : <p className="correction-note">
                    {override ? tr('Counted as correct.', '已算答對。') : tr('Counted as wrong.', '已算答錯。')}{' '}
                    <button className="link" onClick={() => setOverride(null)}>{tr('Undo', '復原')}</button>
                  </p>
            )}
          </NextButton>
        )
        // Nothing to judge (no recording, or neutral tones only): only the student knows.
        : <AnswerButtons question={tr('Did you say it right?', '你念對了嗎？')} no={STUDY.notQuite} yes={STUDY.yes} onAnswer={(yes) => onGrade(yes ? Rating.Good : Rating.Again)} />)}
      {phase === 'ready' && <ContinueButton onClick={() => { setPhase('review'); playWord(word) }} label={STUDY.showAnswer} />}
    </>
  )
}
