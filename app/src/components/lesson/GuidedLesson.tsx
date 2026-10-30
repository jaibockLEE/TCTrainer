// Guided lesson shell: loads the lesson, builds the plan, drives the runner and hosts the step
// components. Steps only report what the student did; this file grades, records and paces.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { State } from 'ts-fsrs'
import { db, today } from '../../lib/db'
import { dailyProgress, type Completion, type DailyProgress } from '../../lib/goal'
import {
  buildPlan, exitLesson, finishLesson, getClipPlayer, getLessonProgress, gradeStep, hashSeed, initRun, isExerciseStep,
  isTeachStep, LessonLoadError, applyRepeatDiscount, priorRunsToday, loadLesson, mulberry32, runReducer, summarize, xpFor,
  type ClipPlayer, type ExerciseStep, type LessonFile, type PlanStep, type StepResponse,
} from '../../lib/lesson'
import { syncNotifications } from '../../lib/notifications'
import { recordLessonAnswer } from '../../lib/progress'
import { getSettings } from '../../lib/settings'
import { getLifetimeXp } from '../../lib/xp'
import { WORDS, WORDS_BY_ID, lessonKey } from '../../lib/vocab'
import { canRecord } from '../../lib/voice'
import { OutOfHearts } from './OutOfHearts'
import { rateVocabAttempt } from './rateWord'
import { FeedbackSheet, StepFrame } from './StepFrame'
import type { AnswerMeta, StepProps } from './steps/common'
import { Cloze } from './steps/Cloze'
import { Comprehension } from './steps/Comprehension'
import { ListenPick } from './steps/ListenPick'
import { MatchPairs } from './steps/MatchPairs'
import { SpeakLine } from './steps/SpeakLine'
import { TranslateChoice } from './steps/TranslateChoice'
import { VocabChoice } from './steps/VocabChoice'
import { WordOrder } from './steps/WordOrder'
import { Summary } from './Summary'
import { Teach } from './Teach'
import './lesson.css'

interface Props {
  book: number
  lesson: number
  /** Leave the guided lesson (back to the lesson page). */
  onDone: () => void
}

interface Loaded {
  lesson: LessonFile
  plan: PlanStep[]
  seed: number
  /** Earlier runs of this lesson today (XP taper). */
  repeatToday: number
}

type Load = { status: 'loading' } | { status: 'error'; message: string } | ({ status: 'ready' } & Loaded)

export default function GuidedLesson({ book, lesson, onDone }: Props) {
  const id = lessonKey(book, lesson)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    ;(async () => {
      const [file, progress, review] = await Promise.all([
        loadLesson(id),
        getLessonProgress(id).catch(() => undefined),
        db.cards.where('state').equals(State.Review).toArray().catch(() => []),
      ])
      if (!file) throw new Error('This lesson is not available.')
      const seed = hashSeed(id, today(), progress?.runs ?? 0)
      const plan = buildPlan(file, {
        words: WORDS,
        rng: mulberry32(seed),
        speakAvailable: canRecord,
        knownWordIds: new Set(review.map((c) => c.wordId)),
      })
      return { lesson: file, plan, seed, repeatToday: priorRunsToday(progress) }
    })().then(
      (r) => { if (live) setLoad({ status: 'ready', ...r }) },
      (e: unknown) => {
        if (!live) return
        const offline = e instanceof LessonLoadError && e.kind === 'offline'
        const message = offline
          ? `${e.message} Save Book ${book} offline to use this lesson without a connection.`
          : e instanceof Error ? e.message : 'The lesson could not be loaded.'
        setLoad({ status: 'error', message })
      },
    )
    return () => { live = false }
  }, [id, book, attempt])

  if (load.status === 'loading') return <p className="note gl-loading" role="status">Loading lesson…</p>
  if (load.status === 'error') {
    return (
      <section className="gl-error" role="alert">
        <h2>Couldn't open the lesson</h2>
        <p>{load.message}</p>
        <div className="done-actions">
          <button type="button" className="primary" onClick={() => { setLoad({ status: 'loading' }); setAttempt((n) => n + 1) }}>Try again</button>
          <button type="button" className="secondary" onClick={onDone}>Back</button>
        </div>
      </section>
    )
  }
  return <Run key={`${id}-${load.seed}`} loaded={load} onDone={onDone} />
}

// ---- one run ------------------------------------------------------------------

function wordIdsOf(step: PlanStep | undefined): string[] {
  if (!step) return []
  switch (step.type) {
    case 'vocab-choice': return [step.wordId]
    case 'match-pairs': return step.pairs.map((p) => p.id)
    case 'cloze': return step.segs[step.blank]?.wordId ? [step.segs[step.blank].wordId!] : []
    default: return []
  }
}

function Run({ loaded, onDone }: { loaded: Loaded; onDone: () => void }) {
  const { lesson, plan, seed, repeatToday } = loaded
  const [state, dispatch] = useReducer(runReducer, undefined, () =>
    initRun(plan, { seed, now: Date.now(), hearts: getSettings().lessonHearts, repeatToday }))
  const [player, setPlayer] = useState<ClipPlayer | null>(null)
  const [interacted, setInteracted] = useState(false)
  const [announce, setAnnounce] = useState('')
  const [exited, setExited] = useState<number | false>(false)
  const [check, setCheck] = useState<{ ready: boolean; check: () => void }>({ ready: false, check: () => {} })
  const [celebration, setCelebration] = useState<Completion | null>(null)
  const [recap, setRecap] = useState<DailyProgress | null>(null)
  /** Lifetime XP when the run began, and once it has been finalized (for the Summary's level bar). */
  const [startXp, setStartXp] = useState<number | null>(null)
  const [endXp, setEndXp] = useState<number | null>(null)

  const latest = useRef(state)
  useEffect(() => { latest.current = state })
  const pending = useRef<Promise<unknown>>(Promise.resolve())
  const recordedXp = useRef(0)
  const answeredKey = useRef('')
  const finalized = useRef(false)

  useEffect(() => { getLifetimeXp().then(setStartXp).catch(() => {}) }, [])

  // The clip player: created, preloaded and disposed with the run.
  useEffect(() => {
    const p = getClipPlayer(lesson)
    p.preload(lesson)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPlayer(p)
    return () => p.dispose()
  }, [lesson])

  // Browsers block audio until the student has touched the page.
  useEffect(() => {
    if (interacted) return
    const on = () => setInteracted(true)
    window.addEventListener('pointerdown', on, { once: true })
    window.addEventListener('keydown', on, { once: true })
    return () => { window.removeEventListener('pointerdown', on); window.removeEventListener('keydown', on) }
  }, [interacted])

  const setCheckable = useCallback((ready: boolean, fn: () => void) => setCheck({ ready, check: fn }), [])

  const step = state.current
  const exercise = step && isExerciseStep(step) ? step : null

  const onAnswer = useCallback((response: StepResponse, meta: AnswerMeta) => {
    const s = latest.current
    const cur = s.current
    if (!cur || !isExerciseStep(cur) || s.status !== 'asking' || s.phase !== 'practice') return
    const key = `${s.restarts}:${cur.id}#${cur.attempt}`
    if (answeredKey.current === key) return
    answeredKey.current = key
    const verdict = gradeStep(cur, response)
    const hinted = meta.hintsUsed > 0
    dispatch({ type: 'ANSWER', result: { correct: verdict.correct, ms: meta.ms, verdict, hintsUsed: hinted }, now: Date.now() })
    const xp = verdict.correct ? applyRepeatDiscount(xpFor(cur, cur.attempt, hinted), repeatToday) : 0
    recordedXp.current += xp
    const kind = cur.type === 'speak-line' ? 'speaking' : 'lesson'
    pending.current = pending.current.then(async () => {
      // rate() counts a rated answer itself; everything else is counted here.
      const rated = cur.type === 'vocab-choice' ? await rateVocabAttempt(cur, verdict.correct, meta.ms).catch(() => false) : false
      await recordLessonAnswer(kind, rated ? 0 : 1, xp)
    }).catch(() => {})
    if (!verdict.correct && s.heartsEnabled && s.hearts > 0) {
      const left = s.hearts - 1
      setAnnounce(`You lost a heart, ${left} left.`)
    } else setAnnounce('')
  }, [repeatToday])

  const onContinue = useCallback(() => {
    setAnnounce('')
    setCheck({ ready: false, check: () => {} })
    dispatch({ type: 'CONTINUE', now: Date.now() })
  }, [])

  // ---- ending the run ------------------------------------------------------------
  const ended = state.phase === 'done' || exited
  const summary = useMemo(() => summarize(exited && state.finishedAt === null ? { ...state, finishedAt: exited } : state), [state, exited])
  const missedIds = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const r of state.results) {
      if (r.correct) continue
      for (const w of wordIdsOf(plan.find((p) => p.id === r.stepId))) {
        const base = WORDS_BY_ID.get(w)
        const key = base?.repeatOf ?? w
        counts[key] = (counts[key] ?? 0) + 1
      }
    }
    return counts
  }, [state.results, plan])

  useEffect(() => {
    if (!ended || finalized.current) return
    finalized.current = true
    ;(async () => {
      await pending.current
      const s = latest.current
      const sum = summarize(s)
      let completion: Completion | null = null
      try {
        completion = s.phase === 'done'
          ? await finishLesson({
            lessonId: lesson.id,
            accuracy: sum.accuracy,
            xp: sum.xp,
            bonusXp: sum.xp - recordedXp.current,
            missed: missedIds,
          })
          : await exitLesson()
        if (completion) syncNotifications()
        setCelebration(completion)
        setRecap(await dailyProgress())
      } catch { /* the summary still shows */ }
      try { setEndXp(await getLifetimeXp()) } catch { /* no XP bar then */ }
    })()
  }, [ended, lesson.id, missedIds])

  const leave = useCallback(() => {
    if (latest.current.results.length === 0) onDone()
    else setExited(Date.now())
  }, [onDone])

  if (!player) return null

  if (ended) {
    const missed = Object.keys(missedIds).map((w) => WORDS_BY_ID.get(w)).filter((w) => !!w)
    return (
      <Summary
        summary={summary}
        partial={state.phase !== 'done'}
        title={`${lesson.title.zh} · ${lesson.title.en}`}
        missed={missed}
        completion={celebration}
        recap={recap}
        startXp={startXp}
        endXp={endXp}
        onCloseCelebration={() => setCelebration(null)}
        onDone={onDone}
      />
    )
  }

  const answered = state.results.length > 0
  const last = state.results[state.results.length - 1]
  const feedback = state.status === 'feedback' && state.verdict ? state.verdict : null
  const frame = {
    progress: state.progress,
    hearts: state.hearts,
    maxHearts: state.maxHearts,
    showHearts: state.heartsEnabled,
    answered,
    announce,
    onExit: leave,
  }

  if (state.phase === 'out-of-hearts') {
    return (
      <StepFrame {...frame}>
        <OutOfHearts
          onRestart={() => { answeredKey.current = ''; dispatch({ type: 'RESTART_EXERCISES' }) }}
          onContinue={() => dispatch({ type: 'CONTINUE_WITHOUT_HEARTS' })}
          onLeave={leave}
        />
      </StepFrame>
    )
  }

  if (step && isTeachStep(step)) {
    return (
      <StepFrame {...frame}>
        <Teach key={`${step.id}#${step.attempt}`} step={step} lesson={lesson} player={player} onContinue={onContinue} />
      </StepFrame>
    )
  }

  const footer = exercise && (
    feedback ? (
      <FeedbackSheet
        key={`${state.restarts}:${exercise.id}#${exercise.attempt}`}
        step={exercise}
        verdict={feedback}
        lesson={lesson}
        player={player}
        retry={!!last && !last.correct && !last.gaveUp}
        heartLost={!!last?.heartLost}
        onContinue={onContinue}
      />
    ) : exercise.type === 'word-order' ? (
      <div className="gl-footer">
        <button type="button" className="primary gl-continue" disabled={!check.ready} onClick={check.check}>Check</button>
      </div>
    ) : null
  )

  return (
    <StepFrame {...frame} footer={footer}>
      {exercise && (
        <div
          key={`${state.restarts}:${exercise.id}#${exercise.attempt}`}
          className="gl-step"
          data-step-id={exercise.id}
          data-attempt={exercise.attempt}
        >
          <StepView
            step={exercise}
            lesson={lesson}
            player={player}
            onAnswer={onAnswer}
            feedback={feedback}
            setCheckable={setCheckable}
            autoPlay={interacted}
            onSkip={() => dispatch({ type: 'SKIP', now: Date.now() })}
          />
        </div>
      )}
    </StepFrame>
  )
}

type HostProps = Omit<StepProps, 'step'> & { step: ExerciseStep; onSkip: () => void }

function StepView({ step, onSkip, ...rest }: HostProps) {
  switch (step.type) {
    case 'vocab-choice': return <VocabChoice {...rest} step={step} />
    case 'match-pairs': return <MatchPairs {...rest} step={step} />
    case 'cloze': return <Cloze {...rest} step={step} />
    case 'word-order': return <WordOrder {...rest} step={step} />
    case 'listen-pick': return <ListenPick {...rest} step={step} />
    case 'translate-choice': return <TranslateChoice {...rest} step={step} />
    case 'comprehension': return <Comprehension {...rest} step={step} />
    case 'speak-line': return <SpeakLine {...rest} step={step} onSkip={onSkip} />
  }
}
