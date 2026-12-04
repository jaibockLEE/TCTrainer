import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { State } from 'ts-fsrs'
import { db, type StudyCard } from '../lib/db'
import { updateSettings, useSettings } from '../lib/settings'
import type { SessionOptions } from '../App'
import { EXERCISES, SENTENCE_DRILL, skillsFor, type Exercise } from '../lib/exercises'
import { useMastery } from '../lib/mastery'
import { dailyProgress, type DailyProgress } from '../lib/goal'
import { dueAll, dueCards, exerciseSummary, practiceMore, startExercise, weakEntries, type ExerciseSummary } from '../lib/srs'
import { sessionLimit, wordCardLimit } from '../lib/sessionSize'
import { mixBatch, nextMixedBatch, wordCount } from '../lib/sessionMix'
import { sentenceBudget } from '../lib/sentences'
import { BOOKS, LESSONS, lessonKey } from '../lib/vocab'
import { booksOpenOnLoad, booksToAdd, isBookOpen, rememberToggle, sessionToggles } from '../lib/bookOpen'
import type { LessonIndexEntry } from '../lib/lesson/load'
import { useLessonProgress } from '../lib/lesson/complete'
import { ActivePrompt } from './ActivePrompt'
import { MasteryBadge } from './MasteryBadge'
import { lessonMasteryView } from './masteryView'
import { OfflineChip } from './OfflineBooks'
import { StudyCarousel } from './StudyCarousel'
import { XpBar } from './XpBar'
import { prefersReducedMotion } from './xpView'
import { SETTINGS_FOCUS_KEY } from './settingsFocus'
import { dueLabel, HEADINGS, HELP, lessonRowLabel, lessonRowName, STUDY_TABS, TERMS, weakLabel, type StudyTab } from '../lib/labels'
import { studySections, studyStage, type StudyStage } from './studyModel'
import { useFit } from '../lib/useFit'
import { tr } from '../lib/i18n'
import { STUDY } from '../lib/l10n/study'
import './home-guided.css'

// The Study sub-tab (Today, Practice, Lessons) is kept while the app is open: coming back from a lesson page or a session
// returns to the same part.
let lastTab: StudyTab = 'today'

/** Stability (days) after which a word counts as mastered. */
const MASTERED_DAYS = 21

function progressLabel(mastered: number, learned: number, learning: number, total: number) {
  return tr(`${mastered} mastered, ${learned} learned, ${learning} learning, of ${total} words`, `共 ${total} 個單字：${mastered} 個已熟練，${learned} 個學會了，${learning} 個學習中`)
}

interface Props {
  onStart: (title: string, cards: StudyCard[], options?: SessionOptions) => void
  onOpenLesson: (book: number, lesson: number) => void
  onGuided: (book: number, lesson: number) => void
  /** Opens the Sentences drill (tap the words of a dialogue line into order). */
  onSentences?: () => void
  onOpenProgress: () => void
  onOpenSettings?: () => void
  /** Opens the Feedback screen (Give feedback in the "most active learners" prompt, components/ActivePrompt.tsx). */
  onOpenFeedback?: () => void
}

export function Home({ onStart, onOpenLesson, onGuided, onSentences, onOpenProgress, onOpenSettings, onOpenFeedback }: Props) {
  const settings = useSettings()
  const [summaries, setSummaries] = useState<Partial<Record<Exercise, ExerciseSummary>>>({})
  const [weak, setWeak] = useState<StudyCard[]>([])
  /** Weak cards showing the "weak word" tag (lib/weak.ts): the "you keep missing" note. */
  const [leeches, setLeeches] = useState(0)
  /** How many words have a review due now (all of them, not one session's worth; a word with several due skills counts once). */
  const [dueCount, setDueCount] = useState(0)
  const [cards, setCards] = useState<StudyCard[]>([])
  const [progress, setProgress] = useState<DailyProgress | null>(null)
  /** 'new' or 'returning', from real data; null until it has loaded (the optional groups are not drawn before that, so nothing flashes in or out). */
  const [stage, setStage] = useState<StudyStage | null>(null)
  /** Lessons with a guided version; empty until loaded, or when offline and not cached. */
  const [guidedIndex, setGuidedIndex] = useState<LessonIndexEntry[]>([])
  const lessonProgress = useLessonProgress()
  const mastery = useMastery()
  const guidedIds = new Set(guidedIndex.map((e) => lessonKey(e.book, e.lesson)))

  useEffect(() => {
    let live = true
    // Loaded on demand so the guided-lesson code stays out of the main bundle.
    import('../lib/lesson/load')
      .then((m) => m.loadLessonIndex())
      .then((rows) => { if (live) setGuidedIndex(rows) })
      .catch(() => {})
    return () => { live = false }
  }, [])

  useEffect(() => {
    let canceled = false
    ;(async () => {
      const entries = await Promise.all(EXERCISES.map(async (e) => [e.id, await exerciseSummary(e.id)] as const))
      const [w, all, p, due, finishedLessons] = await Promise.all([weakEntries(), db.cards.toArray(), dailyProgress(), dueAll(new Date(), Infinity), db.lessons.count()])
      if (!canceled) { setStage(studyStage({ finishedLessons, reviewedCards: all.filter((c) => c.reps > 0).length })); setSummaries(Object.fromEntries(entries)); setWeak(w.map((e) => e.card)); setLeeches(w.filter((e) => e.tagged).length); setDueCount(wordCount(due)); setCards(all); setProgress(p) }
    })()
    return () => { canceled = true }
  }, [settings.newPerDay, settings.activeLessons, settings.dailyGoal])

  // A word's progress is its best progress in any exercise.
  const stability = new Map<string, number>()
  const learnedWords = new Set<string>()
  for (const c of cards) {
    stability.set(c.wordId, Math.max(stability.get(c.wordId) ?? 0, c.stability))
    if (c.state === State.Review) learnedWords.add(c.wordId)
  }
  const sections = stage ? studySections(stage) : { review: false, practiceBySkill: false }

  /**
   * Today's planned cards (due reviews, most overdue first, then new words), or extra practice once those are done, at
   * most "Questions per practice session" at a time (Speaking keeps room for its sentences), one card per word in a
   * random order (lib/sessionMix.ts: a word's other skills wait for a later batch). Cards past the limit stay due;
   * "Keep practicing" takes the next batch of them (words not seen yet in this run first), then extra practice.
   */
  const start = async (e: (typeof EXERCISES)[number]) => {
    const limit = sessionLimit(settings.sessionSize)
    const cardLimit = e.id === 'speaking' && settings.speakSentences ? wordCardLimit(limit, (k) => sentenceBudget(k, true)) : limit
    const seen = new Set<string>()
    const batch = async (planned: StudyCard[], finished?: ReadonlySet<string>) => {
      const picked = mixBatch(planned, cardLimit, { seen, exclude: finished })
      return picked.length ? picked : mixBatch(await practiceMore(e.id), cardLimit, { seen, exclude: finished })
    }
    onStart(e.name, await batch(await startExercise(e.id)), {
      exercise: e.id, limit,
      onMore: async (finished) => batch(await dueCards(skillsFor(e.id)), finished),
    })
  }

  /**
   * A mixed session of what is due now: the most overdue words, one card (skill) per word, in a random order; "more"
   * continues with the next batch (words not seen yet in this run first).
   */
  const startDue = async () => {
    const limit = sessionLimit(settings.sessionSize)
    const seen = new Set<string>()
    const batch = mixBatch(await dueAll(new Date(), Infinity), limit, { seen })
    if (batch.length) onStart(STUDY.dueWords, batch, { limit, onMore: async (finished) => mixBatch(await dueAll(new Date(), Infinity), limit, { seen, exclude: finished }) })
  }

  /**
   * The weak words (a fixed list, weakest first), a batch at a time, one card per word in a random order; "more" offers
   * the cards not practised yet in this run (words not seen yet first).
   */
  const startWeak = () => {
    const limit = sessionLimit(settings.sessionSize)
    const offered = new Set<string>()
    const seen = new Set<string>()
    const first = nextMixedBatch(weak, offered, limit, { seen })
    onStart(TERMS.weakWords, first, weak.length > first.length ? { limit, onMore: async (finished) => nextMixedBatch(weak, offered, limit, { seen, exclude: finished }) } : { limit })
  }

  // Books with a ticked lesson start expanded (the first book when none is ticked). A book the learner opened or closed
  // keeps that for the session; a tick arriving later (synced from another device) only ever opens a book.
  const keysOfBook = useMemo(() => {
    const m = new Map<number, string[]>()
    for (const l of LESSONS) m.set(l.book, [...(m.get(l.book) ?? []), lessonKey(l.book, l.lesson)])
    return (b: number) => m.get(b) ?? []
  }, [])
  const [manualBooks, setManualBooks] = useState<Record<number, boolean>>(sessionToggles)
  const [openBooks, setOpenBooks] = useState(() => booksOpenOnLoad(BOOKS, keysOfBook, settings.activeLessons, manualBooks))
  useEffect(() => {
    const add = booksToAdd(openBooks, manualBooks, BOOKS, keysOfBook, settings.activeLessons)
    if (add.length) setOpenBooks((o) => new Set([...o, ...add]))
  }, [settings.activeLessons, openBooks, manualBooks, keysOfBook])

  // One screen: three sub-tabs, each panel scrolls by itself when its content is longer than the screen. Practice shows
  // once the learner has something to practise (studySections), like the practice section did before.
  const [tab, setTabState] = useState<StudyTab>(lastTab)
  const tabs: StudyTab[] = sections.practiceBySkill ? ['today', 'practice', 'lessons'] : ['today', 'lessons']
  const current: StudyTab = tabs.includes(tab) ? tab : 'today'
  const setTab = (t: StudyTab) => { lastTab = t; setTabState(t) }
  const tabRefs = useRef<Partial<Record<StudyTab, HTMLButtonElement | null>>>({})
  // Today and Practice shrink a level at a time to fit the screen; the Lessons list scrolls (shrinking it gains nothing).
  const homeRef = useRef<HTMLElement>(null)
  useFit(homeRef, (root) => root.querySelector<HTMLElement>(':scope > #study-panel-today:not([hidden]), :scope > #study-panel-practice:not([hidden])'))
  const onTabKey = (e: ReactKeyboardEvent) => {
    const i = tabs.indexOf(current)
    const next = e.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length] : e.key === 'ArrowLeft' ? tabs[(i - 1 + tabs.length) % tabs.length]
      : e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs[tabs.length - 1] : null
    if (!next) return
    e.preventDefault()
    setTab(next)
    tabRefs.current[next]?.focus()
  }

  /** "See all" on the strip's practice slide: the book list is where every finished lesson has its Guided button. */
  const lessonsPanel = useRef<HTMLDivElement>(null)
  const seeAllLessons = () => {
    setTab('lessons')
    requestAnimationFrame(() => {
      const el = lessonsPanel.current
      if (!el) return
      el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' })
      el.focus({ preventScroll: true })
    })
  }
  const panel = (t: StudyTab) => ({ role: 'tabpanel', id: `study-panel-${t}`, 'aria-labelledby': `study-tab-${t}`, hidden: current !== t, className: 'study-panel fit-scroll' } as const)

  const setLessons = (keys: string[], on: boolean) => {
    const rest = settings.activeLessons.filter((k) => !keys.includes(k))
    updateSettings({ activeLessons: on ? [...rest, ...keys] : rest })
  }

  return (
    <section className="home study-fit" ref={homeRef} data-ready={progress ? 'true' : undefined} data-tab={current}>
      <div className="study-tabs" role="tablist" aria-label={STUDY_TABS.label} onKeyDown={onTabKey}>
        {tabs.map((t) => (
          <button
            key={t} type="button" role="tab" id={`study-tab-${t}`} aria-controls={`study-panel-${t}`} aria-selected={current === t}
            tabIndex={current === t ? 0 : -1} className={`study-tab${current === t ? ' on' : ''}`} ref={(el) => { tabRefs.current[t] = el }}
            onClick={() => setTab(t)}
          >{STUDY_TABS[t]}</button>
        ))}
      </div>

      {/* Today: the XP box (level ring and the week), the strip (this week's focus, where you left off, lessons to practice) and the due/weak words. */}
      <div {...panel('today')}>
      <XpBar onOpenProgress={onOpenProgress} />
      <StudyCarousel index={guidedIndex} progress={lessonProgress} active={settings.activeLessons} onGuided={onGuided} onSeeAll={seeAllLessons}
        onChangeGoal={onOpenSettings && (() => { try { sessionStorage.setItem(SETTINGS_FOCUS_KEY, 'daily-goal') } catch { /* it just opens Settings at the top */ } onOpenSettings() })} />
      {sections.review && <section className="review-panel panel" aria-labelledby="home-review-h">
        <h2 id="home-review-h">{HEADINGS.review}</h2>
        <p className="note help">{HELP.review}</p>
        <div className="practice-options">
          <button className="secondary wide" disabled={!dueCount} onClick={startDue}>
            {dueLabel(dueCount)}
          </button>
          <button className="secondary wide" disabled={!weak.length} onClick={startWeak}>
            {weakLabel(wordCount(weak))}
          </button>
        </div>
        {leeches > 0 && <p className="note">{tr(`${leeches} card${leeches === 1 ? ' is' : 's are'} in your weak words that you keep missing.`, `你的易錯字裡有 ${leeches} 張卡片常常答錯。`)}</p>}
      </section>}
      </div>

      {/* Practice: the exercises by skill. */}
      <div {...panel('practice')}>
      {sections.practiceBySkill && <div className="today panel" role="group" aria-labelledby="home-practice-h">
        <h2 id="home-practice-h">{HEADINGS.practiceBySkill}</h2>
        <ul className="exercise-list">
          {EXERCISES.map((e) => {
            const s = summaries[e.id]
            const total = s ? s.reviews + s.fresh : 0
            return (
              <li key={e.id}>
                <button className={`exercise${progress?.done.includes(e.id) ? ' done-today' : ''}`} disabled={!s} onClick={() => start(e)}>
                  <span className="exercise-icon" lang="zh-TW" aria-hidden="true">{e.icon}</span>
                  <span className="exercise-text">
                    <strong>{e.name}</strong>
                    <small>{e.description}</small>
                  </span>
                  <span className="exercise-counts">
                    {!s ? '…' : total ? (
                      <>
                        {s.reviews > 0 && <span className="due">{tr(`${s.reviews} due`, `${s.reviews} 個到期`)}</span>}
                        {s.fresh > 0 && <span className="new">{tr(`${s.fresh} new`, `${s.fresh} 個新字`)}</span>}
                      </>
                    ) : <span className="caught-up">{TERMS.caughtUp}</span>}
                  </span>
                </button>
              </li>
            )
          })}
          {onSentences && (
            <li key={SENTENCE_DRILL.id}>
              <button className="exercise" disabled={!settings.activeLessons.length} onClick={onSentences}>
                <span className="exercise-icon" lang="zh-TW" aria-hidden="true">{SENTENCE_DRILL.icon}</span>
                <span className="exercise-text">
                  <strong>{SENTENCE_DRILL.name}</strong>
                  <small>{SENTENCE_DRILL.description}</small>
                </span>
                <span className="exercise-counts">{!settings.activeLessons.length && <span className="note">{tr('Tick a lesson', '請勾選一課')}</span>}</span>
              </button>
            </li>
          )}
        </ul>
      </div>}
      </div>

      {/* Lessons: the book list. */}
      <div {...panel('lessons')}>
      <div className="panel" ref={lessonsPanel} id="home-lessons" tabIndex={-1}>
        <h2>{HEADINGS.lessons}</h2>
        <p className="note">{HELP.lessons}</p>
        <div className="legend">
          <span><i className="bar mastered" /> {tr('mastered', '已熟練')}</span>
          <span><i className="bar learned" /> {tr('learned', '學會了')}</span>
          <span><i className="bar started" /> {tr('learning', '學習中')}</span>
        </div>
        {BOOKS.map((book) => {
          const lessons = LESSONS.filter((l) => l.book === book)
          const keys = lessons.map((l) => lessonKey(l.book, l.lesson))
          const allOn = keys.every((k) => settings.activeLessons.includes(k))
          const anyOn = keys.some((k) => settings.activeLessons.includes(k))
          return (
            <details key={book} className="book" open={isBookOpen(book, openBooks, manualBooks)} onToggle={(e) => { const o = e.currentTarget.open; if (o === isBookOpen(book, openBooks, manualBooks)) return; rememberToggle(book, o); setManualBooks((m) => (m[book] === o ? m : { ...m, [book]: o })) }}>
              <summary>
                <span className="book-name">{STUDY.book(book)}</span>
                <span className="book-meta">{tr(`${lessons.length} lessons`, `${lessons.length} 課`)}</span>
              </summary>
              <div className="book-offline"><OfflineChip book={book} /></div>
              <label className="radio select-all">
                <input
                  type="checkbox"
                  checked={allOn}
                  ref={(el) => { if (el) el.indeterminate = anyOn && !allOn }}
                  onChange={() => setLessons(keys, !allOn)}
                />
                {tr(`Study all of Book ${book}`, `學習第 ${book} 冊全部`)}
              </label>
              <ul className="lesson-list">
                {lessons.map((l) => {
                  const key = lessonKey(l.book, l.lesson)
                  const ids = [...new Set(l.words.map((w) => w.repeatOf ?? w.id))]
                  const started = ids.filter((id) => stability.has(id)).length
                  const learned = ids.filter((id) => learnedWords.has(id)).length
                  const mv = settings.showMastery ? lessonMasteryView(l.book, l.lesson, mastery) : null
                  const mastered = ids.filter((id) => (stability.get(id) ?? 0) >= MASTERED_DAYS).length
                  return (
                    <li key={key}>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={settings.activeLessons.includes(key)}
                          onChange={() => setLessons([key], !settings.activeLessons.includes(key))}
                          aria-label={tr(`Study Book ${l.book} lesson ${l.lesson}`, `學習第 ${l.book} 冊第 ${l.lesson} 課`)}
                        />
                      </label>
                      <button className="lesson-open" onClick={() => onOpenLesson(l.book, l.lesson)}>
                        <span className="lesson-name">{STUDY.lesson(l.lesson)}</span>
                        <span
                          className="progress"
                          role="img"
                          aria-label={progressLabel(mastered, learned - mastered, started - learned, ids.length)}
                          title={progressLabel(mastered, learned - mastered, started - learned, ids.length)}
                        >
                          {/* Only non-empty segments, so the 2px gaps sit between real ones. */}
                          {mastered > 0 && <span className="bar mastered" style={{ width: `${(mastered / ids.length) * 100}%` }} />}
                          {learned > mastered && <span className="bar learned" style={{ width: `${((learned - mastered) / ids.length) * 100}%` }} />}
                          {started > learned && <span className="bar started" style={{ width: `${((started - learned) / ids.length) * 100}%` }} />}
                        </span>
                        {/* A fixed slot, so the bar is the same size whether or not a mastery percent shows. */}
                        <span className="lesson-mastery-slot">{mv && mv.pct > 0 && <MasteryBadge variant="mini" pct={mv.pct} badge={mv.badge} />}</span>
                        <span className="lesson-count">{learned}/{ids.length}</span>
                      </button>
                      {guidedIds.has(key) && (
                        <button className="secondary lesson-guided" onClick={() => onGuided(l.book, l.lesson)} aria-label={lessonRowName(lessonRowLabel(lessonProgress.has(key)), l.book, l.lesson)}>
                          {lessonRowLabel(lessonProgress.has(key))}
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </details>
          )
        })}
      </div>
      </div>
      {onOpenFeedback && <ActivePrompt active={current === 'today' && progress !== null} onFeedback={onOpenFeedback} />}
    </section>
  )
}
