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
import type { PlacedLine } from '../lib/lesson/tiles'
import { buildSession, finishBuild, type BuildItem } from '../lib/sentenceBuild'
import { getSettings } from '../lib/settings'
import { playSfx } from '../lib/sfx'
import { notifyActivity } from '../lib/sync'
import { Celebration } from './Celebration'
import { GoalRecap } from './DailyGoal'
import { Reading } from './Reading'
import { ComboBadge } from './ComboBadge'
import { FireBar } from './FireBar'
import { AlmostSheet, FeedbackSheet } from './lesson/StepFrame'
import { Mixed, type AnswerMeta } from './lesson/steps/common'
import { WordOrder } from './lesson/steps/WordOrder'
import { tr } from '../lib/i18n'
import { STUDY } from '../lib/l10n/study'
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
  // The daily-goal celebration waits for the end of the session (the "All done" screen), never mid-session; leaving early
  // with ✕ shows it on the way out, so it is never lost (checkDayComplete records the day once).
  const [leaving, setLeaving] = useState(false)
  const exit = () => { if (celebration) setLeaving(true); else onDone() }
  const [recap, setRecap] = useState<DailyProgress | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [noMore, setNoMore] = useState(false)
  /** Sentences already offered in this run, so "Keep practicing" never repeats one. */
  const offered = useRef(new Set<string>())
  const answered = useRef('')
  /** "So close!": the first nearly right answer on a sentence, waiting for Try again; `tries` is 1 once it was used. */
  const [almost, setAlmost] = useState<AlmostKind | null>(null)
  const [tries, setTries] = useState(0)
  /** The line "So close!" held back: Try again starts with it, and the same line is not taken twice. */
  const [tried, setTried] = useState<PlacedLine | null>(null)
  /** Right answers in a row, and the latest celebration of five (ComboBadge). */
  const comboCount = useRef(0)
  const comboSeq = useRef(0)
  const [combo, setCombo] = useState<{ n: number; key: number } | null>(null)
  /** The same count, for the burning progress bar (FireBar). */
  const [streak, setStreak] = useState(0)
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
      setTried('placed' in response ? response.placed : null)
      setAnnounce(almostAnnouncement(v.almost))
      return
    }
    setVerdict(v)
    setTotal((n) => n + 1)
    if (v.correct) setRight((n) => n + 1)
    setAnnounce(verdictAnnouncement(item.step, v))
    const c = nextCombo(comboCount.current, v.correct ? 'right' : 'wrong')
    comboCount.current = c.count
    setStreak(c.count)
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
    setTried(null)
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
    return <section className="review-done"><p className="note" role="status">{STUDY.sentencesReady}</p></section>
  }

  if (items.length === 0) {
    return (
      <section className="review-done sb-empty">
        <h1>{SKILL_DRILLS.sentences}</h1>
        <p>{tr('No sentences to practice yet.', '還沒有可以練習的句子。')}</p>
        <p className="note">{tr('Tick a lesson on the home screen. Its dialogue sentences show up here.', '在首頁勾選一課，它的對話句子就會出現在這裡。')}</p>
        <div className="done-actions"><button className="primary" onClick={onDone}>{STUDY.backHome}</button></div>
      </section>
    )
  }

  if (!item) {
    return (
      <section className="review-done">
        {celebration && <Celebration completion={celebration} onClose={() => setCelebration(null)} />}
        <h1>{STUDY.allDone}</h1>
        <p>{tr(`You finished ${total} sentence${total === 1 ? '' : 's'}, ${right} right.`, `你完成了 ${total} 個句子，答對 ${right} 個。`)}</p>
        {recap && !celebration && <GoalRecap progress={recap} />}
        {noMore && <p className="note">{tr('That is every sentence from your ticked lessons for now. Tick another lesson for more.', '勾選的課程裡的句子目前都練完了。再勾選一課就有更多句子。')}</p>}
        <div className="done-actions">
          {!noMore && (
            <button className="primary" onClick={more} disabled={loadingMore}>{loadingMore ? STUDY.loading : STUDY.keepPracticing}</button>
          )}
          <button className={noMore ? 'primary' : 'secondary'} onClick={onDone}>{STUDY.backHome}</button>
        </div>
      </section>
    )
  }

  const pct = Math.round((at / items.length) * 100)
  return (
    <div className="guided sb">
      {celebration && leaving && <Celebration completion={celebration} onClose={() => { setCelebration(null); onDone() }} />}
      <header className="gl-top">
        <button type="button" className="ghost gl-exit" onClick={exit} aria-label={STUDY.endSession}>✕</button>
        <FireBar pct={pct} streak={streak} label={tr('Sentences progress', '句子練習的進度')} />
        <span className="count sb-count">{STUDY.left(items.length - at)}</span>
      </header>
      <div className="gl-sr" role="status" aria-live="polite">{announce}</div>
      <div className="gl-body">
        <h1 className="sr-only">{SKILL_DRILLS.sentences}</h1>
        <div className="card-tags">
          <span className="skill skill-speaking">{STUDY.sentenceTag}</span>
          <span>{STUDY.bookLesson(item.lesson.book, item.lesson.lesson)}</span>
        </div>
        <Question key={`${item.key}#${tries}`} item={item} verdict={verdict} held={almost !== null} tried={tries > 0 ? tried : null} onAnswer={onAnswer} setCheckable={setCheckable} />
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
          <button type="button" className="primary gl-continue" disabled={!check.ready} onClick={check.check}>{tr('Check', '檢查')}</button>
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

function Question({ item, verdict, held, tried, onAnswer, setCheckable }: {
  item: BuildItem
  verdict: Verdict | null
  /** "So close!" is showing: the answer stays on screen but cannot be changed. */
  held: boolean
  /** The line submitted before "So close!" -> Try again (WordOrder starts with it and refuses it twice). */
  tried: PlacedLine | null
  onAnswer: (r: StepResponse, m: AnswerMeta) => void
  setCheckable: (ready: boolean, fn: () => void) => void
}) {
  const player = usePlayer(item)
  return (
    <div className="gl-step" data-step-id={item.step.id} inert={held}>
      <WordOrder step={item.step} lesson={item.lesson} player={player} onAnswer={onAnswer} feedback={verdict} setCheckable={setCheckable} autoPlay={false} tried={tried} />
    </div>
  )
}

function SheetWithPlayer({ item, verdict, onContinue }: { item: BuildItem; verdict: Verdict; onContinue: () => void }) {
  const player = usePlayer(item)
  return <FeedbackSheet step={item.step} verdict={verdict} lesson={item.lesson} player={player} retry={false} heartLost={false} onContinue={onContinue} />
}
