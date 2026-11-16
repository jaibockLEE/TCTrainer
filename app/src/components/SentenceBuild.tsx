// Study -> Practice by skill -> Sentences: a session of word-order questions built from the dialogue lines of the lessons
// the learner has ticked. The question itself is the guided lesson's WordOrder step and its feedback sheet; this file only
// picks the sentences (lib/sentenceBuild.ts), grades, records and shows the session around them.
import { useCallback, useEffect, useRef, useState } from 'react'
import { checkDayComplete, dailyProgress, type Completion, type DailyProgress } from '../lib/goal'
import { SKILL_DRILLS } from '../lib/labels'
import { nextCombo } from '../lib/combo'
import { almostAnnouncement, verdictAnnouncement } from '../lib/lesson/announce'
import { getClipPlayer, type ClipPlayer } from '../lib/lesson/clips'
import { gradeStep, type AlmostKind, type StepResponse, type Verdict } from '../lib/lesson/grade'
import { syncNotifications } from '../lib/notifications'
import { buildSession, finishBuild, type BuildItem } from '../lib/sentenceBuild'
import { getSettings } from '../lib/settings'
import { playSfx } from '../lib/sfx'
import { notifyActivity } from '../lib/sync'
import { Celebration } from './Celebration'
import { GoalRecap } from './DailyGoal'
import { Reading } from './Reading'
import { ComboBadge } from './ComboBadge'
import { AlmostSheet, FeedbackSheet } from './lesson/StepFrame'
import { Mixed, type AnswerMeta } from './lesson/steps/common'
import { WordOrder } from './lesson/steps/WordOrder'
import './lesson/lesson.css'
import './sentenceBuild.css'

/** The app's wiring: ticked lessons from settings, the lesson files loaded on demand (offline from the cache). */
async function appSession(exclude: ReadonlySet<string>): Promise<BuildItem[]> {
  try {
    const load = await import('../lib/lesson/load')
    return await buildSession({ activeLessons: getSettings().activeLessons, loadIndex: load.loadLessonIndex, loadLesson: load.loadLesson, exclude })
  } catch { return [] }
}

export function SentenceBuild({ onDone }: { onDone: () => void }) {
  const [items, setItems] = useState<BuildItem[] | null>(null)
  const [at, setAt] = useState(0)
  const [verdict, setVerdict] = useState<Verdict | null>(null)
  const [right, setRight] = useState(0)
  const [total, setTotal] = useState(0)
  const [announce, setAnnounce] = useState('')
  const [check, setCheck] = useState<{ ready: boolean; check: () => void }>({ ready: false, check: () => {} })
  const [celebration, setCelebration] = useState<Completion | null>(null)
  const [recap, setRecap] = useState<DailyProgress | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [noMore, setNoMore] = useState(false)
  /** Sentences already offered in this run, so "Keep practicing" never repeats one. */
  const offered = useRef(new Set<string>())
  const answered = useRef('')
  /** "So close!": the first nearly right answer on a sentence, waiting for Try again; `tries` is 1 once it was used. */
  const [almost, setAlmost] = useState<AlmostKind | null>(null)
  const [tries, setTries] = useState(0)
  /** Right answers in a row, and the latest celebration of five (ComboBadge). */
  const comboCount = useRef(0)
  const comboSeq = useRef(0)
  const [combo, setCombo] = useState<{ n: number; key: number } | null>(null)
  const item = items?.[at]
  const finished = !!items && items.length > 0 && !item

  useEffect(() => {
    let live = true
    void appSession(offered.current).then((s) => {
      if (!live) return
      s.forEach((x) => offered.current.add(x.key))
      setItems(s)
    })
    return () => { live = false }
  }, [])

  const celebrateIfComplete = useCallback(() => checkDayComplete().then((c) => {
    if (!c) return
    setCelebration(c)
    syncNotifications()
  }).catch(() => {}), [])

  // The set is done: the same fanfare as a finished lesson or drill, then today's goal.
  useEffect(() => {
    if (!finished) return
    playSfx('complete')
    let canceled = false
    ;(async () => {
      notifyActivity()
      await celebrateIfComplete()
      const p = await dailyProgress()
      if (!canceled) setRecap(p)
    })().catch(() => {})
    return () => { canceled = true }
  }, [finished, celebrateIfComplete])

  const setCheckable = useCallback((ready: boolean, fn: () => void) => setCheck({ ready, check: fn }), [])

  const onAnswer = useCallback((response: StepResponse, _meta: AnswerMeta) => {
    void _meta
    const key = `${item?.key}#${tries}`
    if (!item || answered.current === key) return
    answered.current = key
    const v = gradeStep(item.step, response)
    // Nearly right on the first try: "So close!" and one more go. Nothing is recorded yet.
    if (!v.correct && v.almost && tries === 0) {
      setAlmost(v.almost)
      setAnnounce(almostAnnouncement(v.almost))
      return
    }
    setVerdict(v)
    setTotal((n) => n + 1)
    if (v.correct) setRight((n) => n + 1)
    setAnnounce(verdictAnnouncement(item.step, v))
    const c = nextCombo(comboCount.current, v.correct ? 'right' : 'wrong')
    comboCount.current = c.count
    if (c.celebrate) setCombo({ n: c.count, key: ++comboSeq.current })
    void finishBuild(item, v.correct).then(() => celebrateIfComplete())
  }, [item, tries, celebrateIfComplete])

  const tryAgain = useCallback(() => {
    setAnnounce('')
    setAlmost(null)
    setCheck({ ready: false, check: () => {} })
    setTries(1)
  }, [])

  const next = () => {
    setAnnounce('')
    setVerdict(null)
    setAlmost(null)
    setTries(0)
    setCheck({ ready: false, check: () => {} })
    setAt((n) => n + 1)
  }

  const more = async () => {
    setLoadingMore(true)
    setRecap(null)
    const s = await appSession(offered.current)
    if (s.length) { s.forEach((x) => offered.current.add(x.key)); setItems(s); setAt(0) }
    else setNoMore(true)
    setLoadingMore(false)
  }

  if (!items) {
    return <section className="review-done"><p className="note" role="status">Getting your sentences ready…</p></section>
  }

  if (items.length === 0) {
    return (
      <section className="review-done sb-empty">
        <h1>{SKILL_DRILLS.sentences}</h1>
        <p>No sentences to practice yet.</p>
        <p className="note">Tick a lesson on the home screen. Its dialogue sentences show up here.</p>
        <div className="done-actions"><button className="primary" onClick={onDone}>Back to home</button></div>
      </section>
    )
  }

  if (!item) {
    return (
      <section className="review-done">
        {celebration && <Celebration completion={celebration} onClose={() => setCelebration(null)} />}
        <h1>All done</h1>
        <p>{`You finished ${total} sentence${total === 1 ? '' : 's'}, ${right} right.`}</p>
        {recap && !celebration && <GoalRecap progress={recap} />}
        {noMore && <p className="note">That is every sentence from your ticked lessons for now. Tick another lesson for more.</p>}
        <div className="done-actions">
          {!noMore && (
            <button className="primary" onClick={more} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Keep practicing'}</button>
          )}
          <button className={noMore ? 'primary' : 'secondary'} onClick={onDone}>Back to home</button>
        </div>
      </section>
    )
  }

  const pct = Math.round((at / items.length) * 100)
  return (
    <div className="guided sb">
      {celebration && <Celebration completion={celebration} onClose={() => setCelebration(null)} />}
      <header className="gl-top">
        <button type="button" className="ghost gl-exit" onClick={onDone} aria-label="End session">✕</button>
        <div className="gl-bar" role="progressbar" aria-label="Sentences progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <span className="count sb-count">{items.length - at} left</span>
      </header>
      <div className="gl-sr" role="status" aria-live="polite">{announce}</div>
      <div className="gl-body">
        <h1 className="sr-only">{SKILL_DRILLS.sentences}</h1>
        <div className="card-tags">
          <span className="skill skill-speaking">sentence</span>
          <span>Book {item.lesson.book} · Lesson {item.lesson.lesson}</span>
        </div>
        <Question key={`${item.key}#${tries}`} item={item} verdict={verdict} held={almost !== null} onAnswer={onAnswer} setCheckable={setCheckable} />
        {verdict && (
          <div className="sb-answer" data-testid="sb-answer">
            <p className="sb-answer-hanzi" lang="zh-TW">{item.line.hanzi}</p>
            {item.line.pinyin && <p className="sb-answer-pinyin"><Reading pinyin={item.line.pinyin} /></p>}
            <p className="sb-answer-english"><Mixed text={item.line.english} /></p>
          </div>
        )}
      </div>
      <ComboBadge combo={combo} />
      {almost ? (
        <AlmostSheet key={`${item.key}:almost`} kind={almost} onTryAgain={tryAgain} />
      ) : verdict ? (
        <SheetWithPlayer key={item.key} item={item} verdict={verdict} onContinue={next} />
      ) : (
        <div className="gl-footer">
          <button type="button" className="primary gl-continue" disabled={!check.ready} onClick={check.check}>Check</button>
        </div>
      )}
    </div>
  )
}

/** One lesson clip player per sentence, disposed when it goes (the sheet speaks a right answer through it). */
function usePlayer(item: BuildItem): ClipPlayer {
  const [player] = useState(() => getClipPlayer(item.lesson))
  useEffect(() => () => player.dispose(), [player])
  return player
}

function Question({ item, verdict, held, onAnswer, setCheckable }: {
  item: BuildItem
  verdict: Verdict | null
  /** "So close!" is showing: the answer stays on screen but cannot be changed. */
  held: boolean
  onAnswer: (r: StepResponse, m: AnswerMeta) => void
  setCheckable: (ready: boolean, fn: () => void) => void
}) {
  const player = usePlayer(item)
  return (
    <div className="gl-step" data-step-id={item.step.id} inert={held}>
      <WordOrder step={item.step} lesson={item.lesson} player={player} onAnswer={onAnswer} feedback={verdict} setCheckable={setCheckable} autoPlay={false} />
    </div>
  )
}

function SheetWithPlayer({ item, verdict, onContinue }: { item: BuildItem; verdict: Verdict; onContinue: () => void }) {
  const player = usePlayer(item)
  return <FeedbackSheet step={item.step} verdict={verdict} lesson={item.lesson} player={player} retry={false} heartLost={false} onContinue={onContinue} />
}
