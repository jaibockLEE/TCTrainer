// Guided lesson shell: loads the lesson, builds the plan, drives the runner and hosts the step
// components. Steps only report what the student did; this file grades, records and paces.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { State } from 'ts-fsrs'
import { preloadWord } from '../../lib/audio'
import { db } from '../../lib/db'
import { dailyProgress, type Completion, type DailyProgress } from '../../lib/goal'
import {
  buildPlan, discardRun, exitLesson, finishLesson, fixLeft, freshSeed, getClipPlayer, getLessonProgress, gradeStep, hasProgressed, initRun,
  isExerciseStep, isTeachStep, isWriteStep, LessonLoadError, applyRepeatDiscount, lastUsedLines, lessonBytes, loadLesson, loadRun, mulberry32, warmLesson,
  heartAnnouncement, heartCostFor, heartEventFor, priorRunsToday, restoreState, resumeLabel, runReducer, saveRun, settledWithin, snapshotOf, summarize, writePosition, xpFor,
  type ClipPlayer, type ExerciseStep, type LessonFile, type PlanStep, type ResumeInfo, type RunState, type StepResponse,
  type WriteStep,
} from '../../lib/lesson'
import type { PlacedLine } from '../../lib/lesson/tiles'
import { writeSlots } from '../../lib/lesson/writePos'
import { finishCharacter, groupWritesByChar, loadWriteCandidates, rateCompletedWords, writeXpPaidChars } from '../../lib/lesson/writeResult'
import { clearResumeIntent, getResumeIntent } from '../../lib/lesson/resume'
import { syncNotifications } from '../../lib/notifications'
import { recordLessonAnswer } from '../../lib/progress'
import { almostAnnouncement, verdictAnnouncement } from '../../lib/lesson/announce'
import { comboOf, nextCombo, outcomeOfResult } from '../../lib/combo'
import { ComboBadge } from '../ComboBadge'
import { getSettings, updateSettings } from '../../lib/settings'
import { playSfx } from '../../lib/sfx'
import { lessonToAutoTick, tickedLabel } from '../../lib/lesson/autoTick'
import { loadLessonIndex } from '../../lib/lesson/load'
import { getLifetimeXp } from '../../lib/xp'
import { WORDS, WORDS_BY_ID, findLesson, lessonKey } from '../../lib/vocab'
import { canRecognize, canRecord } from '../../lib/voice'
import { speechDenied } from '../../lib/wordCheck'
import { OutOfHearts } from './OutOfHearts'
import { rateSpeakWords, rateVocabAttempt } from './rateWord'
import { getMastery, needsRefresh, recordSeen, type MasteryRecord } from '../../lib/mastery'
import strokeCharList from '../../data/strokeChars.json'
import { loadStrokes } from '../exercises/hanziWriter'
import { AlmostSheet, FeedbackSheet, StepFrame } from './StepFrame'
import type { AnswerMeta, StepProps } from './steps/common'
import { Cloze } from './steps/Cloze'
import { Comprehension } from './steps/Comprehension'
import { ListenPick } from './steps/ListenPick'
import { MatchPairs } from './steps/MatchPairs'
import { SpeakLine, type PendingSpeak } from './steps/SpeakLine'
import { SpeakWords } from './steps/SpeakWords'
import { TranslateChoice } from './steps/TranslateChoice'
import { VocabChoice } from './steps/VocabChoice'
import { WordOrder } from './steps/WordOrder'
import { Summary } from './Summary'
import { Teach } from './Teach'
import { WriteSheet, WriteWord } from './steps/WriteWord'
import { LESSON_FIX as FIX, LESSON_LOAD as T, LESSON_SPEAK } from '../../lib/l10n/lesson'
import { FixIntro } from './FixIntro'
import './lesson.css'

const STROKE_CHARS: ReadonlySet<string> = new Set(strokeCharList as string[])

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
  /** The lesson file's size: a saved run is only valid against the same file. */
  sig: number
  /** Mastery rows when the run began (the Summary lists words that moved up). */
  masteryBefore: ReadonlyMap<string, MasteryRecord>
  /** Characters that already earned write XP today. */
  writeXpPaid: string[]
  /** Set when the student resumes: the saved run, carried on as it was. */
  resume?: { state: RunState; recordedXp: number; startXp: number | null }
}

type Load =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'choose'; info: ResumeInfo; title: string }
  | ({ status: 'ready' } & Loaded)

export default function GuidedLesson({ book, lesson, onDone }: Props) {
  const id = lessonKey(book, lesson)
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  /** What the student picked before the lesson opened (or on the choice screen); undefined asks when a run is saved. */
  const [choice, setChoice] = useState<'resume' | 'fresh' | undefined>(() => getResumeIntent(id))
  useEffect(() => () => clearResumeIntent(id), [id])

  useEffect(() => {
    let live = true
    ;(async (): Promise<Load> => {
      const [file, progress, review, masteryBefore] = await Promise.all([
        loadLesson(id),
        getLessonProgress(id).catch(() => undefined),
        db.cards.where('state').equals(State.Review).toArray().catch(() => []),
        getMastery(),
      ])
      if (!file) throw new Error(T.notAvailable)
      const sig = lessonBytes(id) ?? 0
      const saved = await loadRun(id, sig).catch(() => null)
      if (saved && choice === undefined) return { status: 'choose', info: saved.info, title: `${file.title.zh} · ${file.title.en}` }
      if (saved && choice === 'resume') {
        const { snapshot, info } = saved
        const state = restoreState(snapshot, info.savedAt, Date.now())
        return {
          status: 'ready', lesson: file, plan: state.plan, seed: state.seed, repeatToday: priorRunsToday(progress), sig,
          masteryBefore, writeXpPaid: state.writeXpPaid,
          resume: { state, recordedXp: snapshot.recordedXp, startXp: snapshot.startXp },
        }
      }
      // A new run: a fresh random seed (kept in the run, so a resume replays the same plan) and other sentences than last time.
      const avoidLines = await lastUsedLines(id)
      if (saved) await discardRun(id)
      const seed = freshSeed()
      const lessonWords = WORDS.filter((w) => w.book === file.book && w.lesson === file.lesson)
      const writeCandidates = await loadWriteCandidates(lessonWords, STROKE_CHARS, getSettings().writeInLessons).catch(() => undefined)
      const reviewIds = new Set(review.map((c) => c.wordId))
      const plan = buildPlan(file, {
        words: WORDS,
        rng: mulberry32(seed),
        speakAvailable: canRecord,
        recognizeAvailable: canRecognize && !speechDenied(),
        knownWordIds: reviewIds,
        avoidLines,
        writeCandidates,
        mastery: masteryBefore,
        reviewWordIds: reviewIds,
        refreshWordIds: new Set([...reviewIds].filter((w) => needsRefresh(w, review))),
      })
      const chars = [...new Set(plan.filter(isWriteStep).flatMap((s) => s.chars))]
      const writeXpPaid = chars.length ? await writeXpPaidChars(chars) : []
      return { status: 'ready', lesson: file, plan, seed, repeatToday: priorRunsToday(progress), sig, masteryBefore, writeXpPaid }
    })().then(
      (r) => { if (live) setLoad(r) },
      (e: unknown) => {
        if (!live) return
        const offline = e instanceof LessonLoadError && e.kind === 'offline'
        const message = offline
          ? T.offlineHint(e.message, book)
          : e instanceof Error ? e.message : T.couldNotLoad
        setLoad({ status: 'error', message })
      },
    )
    return () => { live = false }
  }, [id, book, attempt, choice])

  if (load.status === 'loading') return <p className="note gl-loading" role="status">{T.loading}</p>
  if (load.status === 'error') {
    return (
      <section className="gl-error" role="alert">
        <h1>{T.errorTitle}</h1>
        <p>{load.message}</p>
        <div className="done-actions">
          <button type="button" className="primary" onClick={() => { setLoad({ status: 'loading' }); setAttempt((n) => n + 1) }}>{T.tryAgain}</button>
          <button type="button" className="secondary" onClick={onDone}>{T.back}</button>
        </div>
      </section>
    )
  }
  if (load.status === 'choose') {
    return (
      <section className="gl-resume" aria-labelledby="gl-resume-title">
        <h1 id="gl-resume-title">{T.resumeTitle}</h1>
        <p className="note">{load.title}</p>
        <div className="done-actions">
          <button type="button" className="primary" autoFocus onClick={() => { setLoad({ status: 'loading' }); setChoice('resume') }}>{resumeLabel(load.info)}</button>
          <button type="button" className="secondary" onClick={() => { setLoad({ status: 'loading' }); setChoice('fresh') }}>{T.startOver}</button>
          <button type="button" className="ghost" onClick={onDone}>{T.back}</button>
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
  const { lesson, plan, seed, repeatToday, sig, resume, masteryBefore, writeXpPaid } = loaded
  const [state, dispatch] = useReducer(runReducer, undefined, () =>
    resume?.state ?? initRun(plan, { seed, now: Date.now(), hearts: getSettings().lessonHearts, repeatToday, writeXpPaid }))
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
  /** The next lesson this run added to the study list (a flawless run), until the learner undoes it. */
  const [autoTicked, setAutoTicked] = useState<{ key: string; label: string; undone: boolean } | null>(null)
  /** The latest combo celebration (every fifth right answer in a row), shown briefly by ComboBadge. */
  const [combo, setCombo] = useState<{ n: number; key: string } | null>(null)

  const latest = useRef(state)
  useEffect(() => { latest.current = state })
  const pending = useRef<Promise<unknown>>(Promise.resolve())
  const recordedXp = useRef(resume?.recordedXp ?? 0)
  const startXpRef = useRef<number | null>(null)
  const savedSeq = useRef(0)
  const writtenSeq = useRef(0)
  const answeredKey = useRef('')
  /**
   * The word-order line held back by "So close!" on a showing (`restarts:id#attempt`): after Try again the step starts with
   * it and refuses the same line twice. UI state only (a resumed run asks again with an empty line, as before).
   */
  const [tried, setTried] = useState<{ showing: string; placed: PlacedLine } | null>(null)
  const finalized = useRef(false)
  /** Words whose writing card was already rated in this run, and the rep last reported (a double report is ignored). */
  const rated = useRef(new Set<string>())
  const repKey = useRef('')

  // A resumed run counts the XP it had already earned, whatever else was studied in between.
  useEffect(() => {
    getLifetimeXp().then((xp) => {
      const start = resume ? Math.max(0, xp - resume.recordedXp) : xp
      startXpRef.current = start
      setStartXp(start)
    }).catch(() => {})
  }, [resume])

  // The clip player: created, preloaded and disposed with the run. The lesson's recordings and the words it teaches are
  // fetched in the background and kept on the device (warmLesson), so answers are not kept waiting for the network.
  useEffect(() => {
    const p = getClipPlayer(lesson)
    warmLesson(lesson, findLesson(lesson.book, lesson.lesson)?.words.map((w) => w.id))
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
  // The question's word is loaded while it is on screen, ready for the verdict's "say it" (lib/audio.ts preloadWord).
  const answerWordId = exercise && 'wordId' in exercise ? exercise.wordId : undefined
  useEffect(() => { if (answerWordId) void preloadWord(answerWordId) }, [answerWordId])

  const onAnswer = useCallback((response: StepResponse, meta: AnswerMeta) => {
    const s = latest.current
    const cur = s.current
    if (!cur || !isExerciseStep(cur) || s.status !== 'asking' || s.phase !== 'practice') return
    const key = `${s.restarts}:${cur.id}#${cur.attempt}${s.almostUsed ? ':again' : ''}`
    if (answeredKey.current === key) return
    answeredKey.current = key
    // The answer is in: the question's audio (a listening clip, the comprehension lines) stops, so the verdict sound is
    // heard clearly and the sheet's answer speech follows it (words said by match-pairs at the tap use another player).
    player?.stop()
    const verdict = gradeStep(cur, response)
    const hinted = meta.hintsUsed > 0
    const action = { type: 'ANSWER' as const, result: { correct: verdict.correct, ms: meta.ms, verdict, hintsUsed: hinted }, now: Date.now() }
    // The reducer is pure: what it decides here is what the dispatch below will do.
    const next = runReducer(s, action)
    dispatch(action)
    // Nearly right, first time on this showing: "So close!" and one more try. Nothing is recorded, rated or paid yet.
    if (next.status === 'almost') {
      setTried('placed' in response ? { showing: `${s.restarts}:${cur.id}#${cur.attempt}`, placed: response.placed } : null)
      setAnnounce(almostAnnouncement(verdict.almost ?? 'order'))
      return
    }
    const newest = next.results[next.results.length - 1]
    if (newest && next.results.length > s.results.length) {
      const c = nextCombo(comboOf(s.results), outcomeOfResult(newest))
      if (c.celebrate) setCombo({ n: c.count, key: `${s.restarts}:${next.results.length}` })
    }
    // The runner's own hint flag: it also counts a hint taken on this showing's "almost" try.
    const xp = verdict.correct || verdict.partial ? applyRepeatDiscount(xpFor(cur, cur.attempt, newest?.hintsUsed ?? hinted, verdict.score), repeatToday) : 0
    recordedXp.current += xp
    const kind = cur.type === 'speak-line' || cur.type === 'speak-words' ? 'speaking' : 'lesson'
    pending.current = pending.current.then(async () => {
      // rate() counts a rated answer itself; everything else is counted here.
      const rated = cur.type === 'vocab-choice' ? await rateVocabAttempt(cur, verdict.correct, meta.ms).catch(() => false)
        : cur.type === 'speak-words' && 'words' in response ? (await rateSpeakWords(cur, response.words, meta.ms).catch(() => 0)) > 0
          : false
      await recordLessonAnswer(kind, rated ? 0 : 1, xp, new Date(), lesson.id)
    }).catch(() => {})
    // The feedback sheet is only read when navigated to: say the verdict, the right answer and any lost heart here.
    setAnnounce(verdictAnnouncement(cur, verdict, !verdict.correct && s.heartsEnabled && heartCostFor(cur) > 0 ? heartAnnouncement(s.mistakes + 1, s.maxHearts) : undefined))
    // One tap (owner, 2026-12): a judged speaking attempt's Continue grades AND moves on, no feedback sheet (the step's
    // review already showed the verdict and played its sound). The announcement above still says the verdict.
    if (meta.advance && next.status === 'feedback') {
      setCheck({ ready: false, check: () => {} })
      dispatch({ type: 'CONTINUE', now: Date.now() })
    }
  }, [repeatToday, lesson.id, player])

  // One finished character write of the word being written. The last one resolves the step: the results of its
  // characters (XP included) are read from the reducer here so the profile, mastery and XP writes use exactly what
  // the runner decided.
  const onWriteRep = useCallback((mistakes: number, assisted: boolean, strokes?: number) => {
    const s = latest.current
    const cur = s.current
    if (!cur || !isWriteStep(cur) || s.status !== 'asking' || s.phase !== 'practice') return
    const at = writePosition(s.partial?.stepId === cur.id ? s.partial.reps : cur.chars.map(() => []))
    const key = `${s.restarts}:${cur.id}:${at.rep + 1}:${at.ci}`
    if (repKey.current === key) return
    repKey.current = key
    const action = { type: 'WRITE_REP' as const, mistakes, assisted, strokes, now: Date.now() }
    const next = runReducer(s, action)
    dispatch(action)
    // One entry per character: a character written at two positions (謝謝) is one profile update with all its writes.
    for (const g of groupWritesByChar(next.writes.slice(s.writes.length))) {
      const xp = next.writes.slice(s.writes.length).filter((r) => r.char === g.char && !r.skipped)
        .reduce((t, r) => t + (r.xp > 0 ? applyRepeatDiscount(r.xp, repeatToday) : 0), 0)
      recordedXp.current += xp
      pending.current = pending.current.then(async () => {
        const strokes = await loadStrokes(g.char).then((d) => d.strokes.length, () => undefined)
        await finishCharacter(g.char, g.reps, { strokes, xpAwarded: g.xpAwarded })
        if (xp !== 0) await recordLessonAnswer('lesson', 0, xp, new Date(), lesson.id)
      }).catch(() => {})
    }
  }, [repeatToday, lesson.id])

  // "Try again" on the "So close!" sheet: the same step, fresh (its next answer is graded as usual).
  const onTryAgain = useCallback(() => {
    setAnnounce('')
    setCheck({ ready: false, check: () => {} })
    dispatch({ type: 'TRY_AGAIN' })
  }, [])

  const onWriteSkip = useCallback((rest: boolean) => {
    setCheck({ ready: false, check: () => {} })
    dispatch({ type: 'SKIP', rest, now: Date.now() })
  }, [])

  const onContinue = useCallback(() => {
    setAnnounce('')
    setCheck({ ready: false, check: () => {} })
    const cur = latest.current.current
    if (cur?.type === 'intro-vocab') for (const id of cur.wordIds) void recordSeen(id)
    dispatch({ type: 'CONTINUE', now: Date.now() })
  }, [])

  // ---- saving the run so it can be resumed ----------------------------------------------
  /** Writes the run as it is now (a finished run is discarded instead). A debounced save waits for the answer's XP write first. */
  const persist = useCallback((now: boolean): Promise<unknown> => {
    const s = latest.current
    if (s.phase === 'done') return discardRun(lesson.id)
    if (!hasProgressed(s)) return Promise.resolve()
    const snap = snapshotOf(s, { recordedXp: recordedXp.current, startXp: startXpRef.current ?? resume?.startXp ?? null })
    const seq = ++savedSeq.current
    const write = async () => {
      if (seq < writtenSeq.current) return // a later save already went out
      writtenSeq.current = seq
      await saveRun(lesson.id, sig, snap).catch(() => {})
    }
    return now ? write() : pending.current.then(write)
  }, [lesson.id, sig, resume])

  useEffect(() => {
    const t = setTimeout(() => { void persist(false) }, 250)
    return () => clearTimeout(t)
  }, [state, persist])

  useEffect(() => {
    const flush = () => { void persist(true) }
    const onHide = () => { if (document.visibilityState === 'hidden') flush() }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [persist])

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
      await settledWithin(pending.current, 5000)
      const s = latest.current
      try {
        for (const id of await rateCompletedWords(s.plan, s.writes, rated.current)) rated.current.add(id)
      } catch { /* the writing cards are rated next time */ }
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
        if (s.phase === 'done') {
          // A run cleared without losing a heart adds the next lesson to the study list (never removes anything).
          try {
            const next = lessonToAutoTick(await loadLessonIndex(), lesson.id, getSettings().activeLessons, sum, (b, l) => !!findLesson(b, l))
            if (next) {
              const key = lessonKey(next.book, next.lesson)
              updateSettings({ activeLessons: [...getSettings().activeLessons, key] })
              setAutoTicked({ key, label: tickedLabel(next, Number(lesson.id.split('-')[0])), undone: false })
            }
          } catch { /* the study list stays as it was */ }
        }
        setCelebration(completion)
        setRecap(await dailyProgress())
      } catch { /* the summary still shows */ }
      try { setEndXp(await getLifetimeXp()) } catch { /* no XP bar then */ }
    })()
  }, [ended, lesson.id, missedIds])

  // Leaving keeps the run: it can be resumed any time in the next 14 days.
  const leave = useCallback(() => {
    void persist(true)
    if (latest.current.results.length === 0 && latest.current.writes.length === 0) onDone()
    else setExited(Date.now())
  }, [onDone, persist])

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
        masteryBefore={masteryBefore}
        startXp={startXp}
        endXp={endXp}
        autoTicked={autoTicked}
        onUndoTick={() => {
          if (!autoTicked || autoTicked.undone) return
          updateSettings({ activeLessons: getSettings().activeLessons.filter((k) => k !== autoTicked.key) })
          setAutoTicked({ ...autoTicked, undone: true })
        }}
        onCloseCelebration={() => setCelebration(null)}
        onDone={onDone}
      />
    )
  }

  const answered = state.results.length > 0 || state.writes.length > 0 || !!state.partial
  const last = state.results[state.results.length - 1]
  const feedback = state.status === 'feedback' && state.verdict ? state.verdict : null
  const almost = state.status === 'almost'
  // After "Try again" the step is shown afresh (new key: empty answer line, the stopwatch restarted).
  const showing = step ? `${step.id}#${step.attempt}${state.almostUsed && !almost ? ':again' : ''}` : ''
  const fixIntro = !!state.fixIntro && state.phase === 'practice'
  // "Mistake 2 of 4" on a step of the Fix your mistakes section; also said in the live region when the step comes up.
  const fixChip = exercise?.fix && !fixIntro ? FIX.chip(exercise.fix, Math.max(exercise.fix, state.fixTotal ?? 0)) : ''
  const frame = {
    stepKey: `${state.phase}:${state.restarts}:${fixIntro ? 'fix-intro' : showing}`,
    progress: state.progress,
    streak: comboOf(state.results),
    mistakes: state.mistakes,
    maxHearts: state.maxHearts,
    showHearts: state.heartsEnabled,
    answered,
    announce: announce || (state.status === 'asking' ? fixChip : ''),
    onExit: leave,
  }

  // The combo badge sits beside every screen of the run (same place in the tree, so it survives a change of screen).
  const withCombo = (body: ReactNode) => <>{body}<ComboBadge combo={combo} /></>

  if (state.phase === 'out-of-hearts') {
    return withCombo(
      <StepFrame {...frame}>
        <OutOfHearts
          onRestart={() => { answeredKey.current = ''; dispatch({ type: 'RESTART_EXERCISES' }) }}
          onContinue={() => dispatch({ type: 'CONTINUE_WITHOUT_HEARTS' })}
          onLeave={leave}
        />
      </StepFrame>,
    )
  }

  if (fixIntro) {
    return withCombo(
      <StepFrame {...frame}>
        <FixIntro count={fixLeft(state)} onContinue={onContinue} />
      </StepFrame>,
    )
  }

  if (step && isTeachStep(step)) {
    return withCombo(
      <StepFrame {...frame}>
        <Teach key={`${step.id}#${step.attempt}`} step={step} lesson={lesson} player={player} onContinue={onContinue} />
      </StepFrame>,
    )
  }

  if (step && isWriteStep(step)) {
    return withCombo(<WriteView step={step} state={state} frame={frame} autoPlay={interacted} onRep={onWriteRep} onSkip={onWriteSkip} onContinue={onContinue} />)
  }

  const footer = exercise && (
    almost ? (
      <AlmostSheet key={`${state.restarts}:${exercise.id}#${exercise.attempt}:almost`} kind={state.verdict?.almost ?? 'order'} onTryAgain={onTryAgain} />
    ) : feedback ? (
      <FeedbackSheet
        key={`${state.restarts}:${exercise.id}#${exercise.attempt}`}
        step={exercise}
        verdict={feedback}
        lesson={lesson}
        player={player}
        retry={!!last && !last.correct && !last.gaveUp}
        heartLost={!!last?.heartLost}
        heartEvent={last?.heartLost ? heartEventFor(state.mistakes) : undefined}
        onContinue={onContinue}
      />
    ) : exercise.type === 'word-order' ? (
      <div className="gl-footer">
        <button type="button" className="primary gl-continue" disabled={!check.ready} onClick={check.check}>{T.check}</button>
      </div>
    ) : exercise.type === 'speak-line' && check.ready ? (
      // The judged recording's one button, always in view under the step (SpeakLine onPending).
      <SpeakContinue onClick={check.check} />
    ) : null
  )

  return withCombo(
    <StepFrame {...frame} footer={footer}>
      {exercise && (
        <div
          key={`${state.restarts}:${showing}`}
          className="gl-step"
          data-step-id={exercise.id}
          data-attempt={exercise.attempt}
          data-again={state.almostUsed && !almost ? '' : undefined}
          data-fix={exercise.fix}
          inert={almost}
        >
          {fixChip && <p className="gl-fix-chip" data-testid="fix-chip"><span aria-hidden="true">↻ </span>{fixChip}</p>}
          <StepView
            step={exercise}
            lesson={lesson}
            player={player}
            onAnswer={onAnswer}
            feedback={feedback}
            setCheckable={setCheckable}
            autoPlay={interacted}
            tried={state.almostUsed && tried?.showing === `${state.restarts}:${exercise.id}#${exercise.attempt}` ? tried.placed : null}
            onSkip={() => dispatch({ type: 'SKIP', now: Date.now() })}
          />
        </div>
      )}
    </StepFrame>,
  )
}

type HostProps = Omit<StepProps, 'step'> & { step: ExerciseStep; onSkip: () => void; tried: PlacedLine | null }

/** A judged speak-line's Continue: grades and moves on (Enter / Space too, unless another control has focus). */
function SpeakContinue({ onClick }: { onClick: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, dialog')) return
      e.preventDefault()
      onClick()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClick])
  return (
    <div className="gl-footer">
      <button type="button" className="primary gl-continue sl-submit" onClick={onClick}>{LESSON_SPEAK.continue}</button>
    </div>
  )
}

function StepView({ step, onSkip, tried, ...rest }: HostProps) {
  const { setCheckable } = rest
  // A stable callback (SpeakLine offers its pending answer from an effect).
  const onPending = useCallback((p: PendingSpeak | null) => setCheckable?.(!!p, p ? p.commit : () => {}), [setCheckable])
  switch (step.type) {
    case 'vocab-choice': return <VocabChoice {...rest} step={step} />
    case 'match-pairs': return <MatchPairs {...rest} step={step} />
    case 'cloze': return <Cloze {...rest} step={step} />
    case 'word-order': return <WordOrder {...rest} step={step} tried={tried} />
    case 'listen-pick': return <ListenPick {...rest} step={step} />
    case 'translate-choice': return <TranslateChoice {...rest} step={step} />
    case 'comprehension': return <Comprehension {...rest} step={step} />
    case 'speak-line': return <SpeakLine {...rest} step={step} onSkip={onSkip} onPending={onPending} />
    case 'speak-words': return <SpeakWords {...rest} step={step} onSkip={onSkip} />
  }
}

/** The writing step: the square while reps are written, then the calm "character done" sheet. */
function WriteView({ step, state, frame, autoPlay, onRep, onSkip, onContinue }: {
  step: WriteStep
  state: RunState
  frame: Omit<ComponentProps<typeof StepFrame>, 'children' | 'footer'>
  autoPlay: boolean
  onRep: (mistakes: number, assisted: boolean, strokes?: number) => void
  onSkip: (rest: boolean) => void
  onContinue: () => void
}) {
  const finished = state.status === 'feedback'
  const at = state.partial?.stepId === step.id ? state.partial : null
  const rep = at ? at.rep + 1 : 1
  const ci = at ? at.ci : 0
  const results = finished ? state.writes.slice(-step.chars.length) : []
  const canSkipRest = state.writes.some((w) => w.skipped) && state.queue.slice(1).some(isWriteStep)
  // The word is written: the same verdict sound as every other answer (the chime when every character qualified,
  // otherwise the soft "not quite"), once per showing, before the sheet says the word. A skipped word makes none.
  const graded = finished && results.length > 0 && !results[0].skipped
  const qualified = graded && results.every((r) => r.qualified)
  const sounded = useRef('')
  useEffect(() => {
    if (!graded) return
    const key = `${state.restarts}:${step.id}#${step.attempt}`
    if (sounded.current === key) return
    sounded.current = key
    playSfx(qualified ? 'correct' : 'wrong')
  }, [graded, qualified, state.restarts, step.id, step.attempt])
  return (
    <StepFrame {...frame} footer={finished && results.length > 0 && !results[0].skipped ? <WriteSheet key={step.id} results={results} word={writeSlots(step).map((s) => s.char).join('')} onContinue={onContinue} /> : null}>
      <div key={`${state.restarts}:${step.id}`} className="gl-step" data-step-id={step.id} data-attempt={step.attempt}>
        <WriteWord
          step={step}
          rep={finished ? step.reps : rep}
          ci={finished ? step.chars.length - 1 : ci}
          finished={finished}
          autoPlay={autoPlay}
          canSkipRest={canSkipRest}
          onRep={onRep}
          onSkip={onSkip}
        />
      </div>
    </StepFrame>
  )
}
