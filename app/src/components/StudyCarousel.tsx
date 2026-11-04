import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import type { LessonProgress } from '../lib/db'
import { cachedMe, refreshBoard, useLeaderboard, type BoardMe } from '../lib/leaderboard'
import type { LessonIndexEntry } from '../lib/lesson/load'
import { nextGuided } from '../lib/lesson/next'
import { discardRun, resumeLabel, setResumeIntent, useSavedRuns } from '../lib/lesson/resume'
import { useMastery } from '../lib/mastery'
import { useSettings } from '../lib/settings'
import { lessonKey } from '../lib/vocab'
import type { Exercise } from '../lib/exercises'
import { FocusCard } from './Focus'
import { GoalSlide } from './GoalSlide'
import { FOCUS_HIDDEN_KEY, focusLessonsOf, isFocusHidden, practiceRows, slideAt, slidesFor, type SlideId } from './focusModel'
import { chooseSuggestion, formatPct, lessonMasteryView } from './masteryView'
import { currentWeekUtc, showFriendsTab } from './leaderboardModel'
import { prefersReducedMotion } from './xpView'
import './carousel.css'
import './mastery.css'

interface Props {
  index: LessonIndexEntry[]
  progress: Map<string, LessonProgress>
  /** Ticked lessons (settings.activeLessons). */
  active: string[]
  onGuided: (book: number, lesson: number) => void
  /** "See all" on the practice slide: bring the book list into view. */
  onSeeAll?: () => void
  /** The goal slide's launchers (the same ones the Due button and the exercise list use). */
  dueCount: number
  onReviewDue: () => void
  onExercise: (id: Exercise) => void
  onChangeGoal?: () => void
}

const readHidden = (): string | null => { try { return localStorage.getItem(FOCUS_HIDDEN_KEY) } catch { return null } }
const writeHidden = (week: string) => { try { localStorage.setItem(FOCUS_HIDDEN_KEY, week) } catch { /* private mode: it just comes back next visit */ } }

/**
 * The weekly focus of the learner's groups. Only fetched when the Friends feature is on and the learner is signed in;
 * the last answer is read from the cache first, so it shows offline and never holds up the page.
 */
function useWeeklyFocus(): { lessons: string[]; week: string } {
  const auth = useAuth()
  const on = showFriendsTab(auth.config.leaderboard, auth.status)
  const lb = useLeaderboard()
  const cached = useMemo<BoardMe | null>(() => (on ? cachedMe()?.data ?? null : null), [on])
  useEffect(() => {
    if (!on) return
    void refreshBoard().catch(() => {})
  }, [on])
  const [thisWeek] = useState(() => currentWeekUtc(Date.now()))
  const me = on ? lb.me ?? cached : null
  return { lessons: focusLessonsOf(me?.groups), week: me?.week.start ?? thisWeek }
}

/**
 * Study tab, under the XP box: a swipeable strip of cards. This week's focus (when one of the learner's groups has one),
 * then "pick up where you left off", then today's goal, then "practice a previous lesson" (once a lesson is finished). Plain CSS scroll-snap, so it also works with keys, the arrows and the dots.
 */
export function StudyCarousel({ index, progress, active, onGuided, onSeeAll, dueCount, onReviewDue, onExercise, onChangeGoal }: Props) {
  const focus = useWeeklyFocus()
  const [hiddenWeek, setHiddenWeek] = useState(readHidden)
  const runs = useSavedRuns()
  const next = useMemo(() => nextGuided(index, progress, active, runs), [index, progress, active, runs])
  const mastery = useMastery()
  const { showMastery, dailyGoal } = useSettings()
  const suggestion = useMemo(() => (showMastery && next ? chooseSuggestion(index, mastery, next.entry) : null), [showMastery, index, mastery, next])
  const practice = useMemo(
    () => practiceRows(index, (e) => progress.has(lessonKey(e.book, e.lesson)), (e) => lessonMasteryView(e.book, e.lesson, mastery).pct),
    [index, progress, mastery],
  )
  const slides: SlideId[] = slidesFor({ focus: focus.lessons, focusHidden: isFocusHidden(hiddenWeek, focus.week), hasContinue: !!next, hasPractice: practice.total > 0 })
  const track = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState(0)
  const goal = useRef<number | null>(null)
  const goalTimer = useRef(0)
  const count = slides.length

  const goTo = useCallback((i: number) => {
    const el = track.current
    if (!el) return
    const to = Math.min(count - 1, Math.max(0, i))
    el.scrollTo({ left: to * el.clientWidth, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    setAt(to)
    // While the smooth scroll runs its scroll events pass through the slide we left; they must not move the dot back.
    goal.current = to
    window.clearTimeout(goalTimer.current)
    goalTimer.current = window.setTimeout(() => { goal.current = null }, 800)
  }, [count])

  // Hiding the focus slide leaves one slide: start from the beginning.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAt(0)
    track.current?.scrollTo({ left: 0, behavior: 'auto' })
  }, [count])

  if (count === 0) return null
  const entry = next?.entry
  const offline = typeof navigator !== 'undefined' && !navigator.onLine

  return (
    <section className="carousel" aria-roledescription="carousel" aria-label="This week, where you left off, today's goal, and lessons to practice" data-slides={count}>
      <div
        className="car-track" ref={track} tabIndex={count > 1 ? 0 : undefined}
        onScroll={(e) => {
          const i = slideAt(e.currentTarget.scrollLeft, e.currentTarget.clientWidth, count)
          if (goal.current !== null) { if (i === goal.current) goal.current = null; return }
          setAt(i)
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget || count < 2) return
          if (e.key === 'ArrowRight') { e.preventDefault(); goTo(at + 1) }
          if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(at - 1) }
        }}
      >
        {/* Slides that are not showing are inert: out of the tab order and the accessibility tree (arrows, dots and the arrow keys move between them). */}
        {slides.map((s, i) => (
          <div key={s} className="car-slide" role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${count}`} data-slide={s} inert={count > 1 && i !== at}>
            {s === 'focus' ? (
              <FocusCard
                lessons={focus.lessons} index={index} onGuided={onGuided}
                onDismiss={() => { writeHidden(focus.week); setHiddenWeek(focus.week) }}
              />
            ) : s === 'goal' ? (
              <GoalSlide dueCount={dueCount} dailyGoal={dailyGoal} onReviewDue={onReviewDue} onExercise={onExercise} onChangeGoal={onChangeGoal} />
            ) : s === 'practice' ? (
              <section className="focus-slide-card practice-slide" aria-labelledby="home-practice-h">
                <h2 id="home-practice-h" className="focus-slide-h">Practice a previous lesson</h2>
                <ul className="practice-list">
                  {practice.rows.map(({ entry: e, pct }) => (
                    <li key={e.id} data-lesson={e.id}>
                      <span className="practice-text">
                        <strong>Book {e.book} · Lesson {e.lesson}</strong>
                        <small><span lang="zh-TW">{e.title.zh}</span> · {e.title.en}</small>
                      </span>
                      {showMastery && <span className="practice-pct" aria-label={`Mastery ${Math.round(pct)} percent`}>{formatPct(pct)}</span>}
                      <button type="button" className="secondary practice-go" onClick={() => onGuided(e.book, e.lesson)}>
                        Practice<span className="guided-sr"> guided lesson: Book {e.book} lesson {e.lesson}, {e.title.en}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {practice.total > practice.rows.length && onSeeAll && (
                  <button type="button" className="practice-all" onClick={onSeeAll}>See all {practice.total} finished lessons</button>
                )}
              </section>
            ) : entry && next && (
              <section className="focus-slide-card continue-slide" aria-labelledby="home-continue-h">
                <h2 id="home-continue-h" className="focus-slide-h">{next.resume || next.completed > 0 ? 'Pick up where you left off' : 'Start here'}</h2>
                <p className="continue-where"><strong>Book {entry.book} · Lesson {entry.lesson}</strong></p>
                <p className="note small continue-title"><span lang="zh-TW">{entry.title.zh}</span> · {entry.title.en}</p>
                <p className="note small continue-hint">
                  {next.allDone ? 'All guided lessons completed. Practice the one you know least. ' : ''}
                  Lesson {next.position} of {next.inBook} in Book {entry.book}, {next.completed} completed overall
                </p>
                <button
                  type="button" className="primary carousel-continue"
                  onClick={() => {
                    if (next.resume) setResumeIntent(entry.id, 'resume')
                    onGuided(entry.book, entry.lesson)
                  }}
                >
                  {next.resume ? resumeLabel(next.resume) : next.allDone ? 'Practice again' : next.completed > 0 ? 'Continue' : 'Start'}
                  <span className="guided-sr"> guided lesson: Book {entry.book} lesson {entry.lesson}, {entry.title.en}</span>
                </button>
                {next.resume && (
                  <button
                    type="button" className="secondary carousel-restart"
                    onClick={async () => {
                      await discardRun(entry.id)
                      setResumeIntent(entry.id, 'fresh')
                      onGuided(entry.book, entry.lesson)
                    }}
                  >
                    Start over<span className="guided-sr"> guided lesson: Book {entry.book} lesson {entry.lesson}</span>
                  </button>
                )}
                {suggestion && (
                  <p className="guided-suggest" data-testid="mastery-suggestion">
                    <button type="button" onClick={() => onGuided(suggestion.book, suggestion.lesson)}>{suggestion.text}</button>
                  </p>
                )}
                {offline && <p className="note small">Needs a connection unless the book is saved offline.</p>}
              </section>
            )}
          </div>
        ))}
      </div>
      {count > 1 && (
        <div className="car-nav">
          <button type="button" className="car-arrow" onClick={() => goTo(at - 1)} disabled={at === 0} aria-label="Previous card"><span aria-hidden="true">‹</span></button>
          <div className="car-dots">
            {slides.map((s, i) => (
              <button key={s} type="button" className="car-dot" aria-label={`Show card ${i + 1} of ${count}`} aria-current={i === at ? 'true' : undefined} onClick={() => goTo(i)}>
                <i aria-hidden="true" />
              </button>
            ))}
          </div>
          <button type="button" className="car-arrow" onClick={() => goTo(at + 1)} disabled={at === count - 1} aria-label="Next card"><span aria-hidden="true">›</span></button>
        </div>
      )}
    </section>
  )
}
