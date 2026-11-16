import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { tr } from '../lib/i18n'
import { useAuth } from '../lib/auth'
import type { LessonProgress } from '../lib/db'
import { cachedMe, refreshBoard, useLeaderboard, type BoardMe } from '../lib/leaderboard'
import type { LessonIndexEntry } from '../lib/lesson/load'
import { BUTTONS } from '../lib/labels'
import { nextGuided } from '../lib/lesson/next'
import { discardRun, resumeLabel, setResumeIntent, useSavedRuns } from '../lib/lesson/resume'
import { useMastery } from '../lib/mastery'
import { useSettings } from '../lib/settings'
import { lessonKey } from '../lib/vocab'
import { FocusCard } from './Focus'
import { GoalSlide } from './GoalSlide'
import { focusGroupsOf, type GroupFocusCard, isFocusSlide, practiceRows, slideAt, slidesFor, type SlideId } from './focusModel'
import { chooseSuggestion, formatPct, lessonMasteryView } from './masteryView'
import { showFriendsTab } from './leaderboardModel'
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
  onChangeGoal?: () => void
}

/**
 * The weekly focus of each of the learner's groups (one card per group). Only fetched when the Friends feature is on and the learner is signed in;
 * the last answer is read from the cache first, so it shows offline and never holds up the page.
 */
function useWeeklyFocus(): GroupFocusCard[] {
  const auth = useAuth()
  const on = showFriendsTab(auth.config.leaderboard, auth.status)
  const lb = useLeaderboard()
  const cached = useMemo<BoardMe | null>(() => (on ? cachedMe()?.data ?? null : null), [on])
  useEffect(() => {
    if (!on) return
    void refreshBoard().catch(() => {})
  }, [on])
  const me = on ? lb.me ?? cached : null
  return useMemo(() => focusGroupsOf(me?.groups), [me])
}

/**
 * Study tab, under the XP box: a swipeable strip of cards. This week's focus (when one of the learner's groups has one),
 * then "pick up where you left off", then today's goal, then "practice a previous lesson" (once a lesson is finished). Plain CSS scroll-snap, so it also works with keys, the arrows and the dots.
 */
export function StudyCarousel({ index, progress, active, onGuided, onSeeAll, onChangeGoal }: Props) {
  const focus = useWeeklyFocus()
  const runs = useSavedRuns()
  const next = useMemo(() => nextGuided(index, progress, active, runs), [index, progress, active, runs])
  const mastery = useMastery()
  const { showMastery, dailyGoal } = useSettings()
  const suggestion = useMemo(() => (showMastery && next ? chooseSuggestion(index, mastery, next.entry) : null), [showMastery, index, mastery, next])
  const practice = useMemo(
    () => practiceRows(index, (e) => progress.has(lessonKey(e.book, e.lesson)), (e) => lessonMasteryView(e.book, e.lesson, mastery).pct),
    [index, progress, mastery],
  )
  const slides: SlideId[] = slidesFor({ focus, hasContinue: !!next, hasPractice: practice.total > 0 })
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

  // When the set of slides changes (the focus arrives, a lesson is finished), start from the beginning.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAt(0)
    track.current?.scrollTo({ left: 0, behavior: 'auto' })
  }, [count])

  if (count === 0) return null
  const entry = next?.entry
  const offline = typeof navigator !== 'undefined' && !navigator.onLine

  return (
    <section className="carousel" aria-roledescription="carousel" aria-label={tr("This week, where you left off, today's goal, and lessons to practice", '本週、上次學到哪裡、今天的目標和要練習的課程')} data-slides={count}>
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
          <div key={s} className="car-slide" role="group" aria-roledescription="slide" aria-label={tr(`${i + 1} of ${count}`, `第 ${i + 1} 張，共 ${count} 張`)} data-slide={isFocusSlide(s) ? 'focus' : s} inert={count > 1 && i !== at}>
            {isFocusSlide(s) ? (
              <FocusCard slide groupId={s.slice(6)} groupName={focus.find((g) => g.id === s.slice(6))?.name} lessons={focus.find((g) => g.id === s.slice(6))?.lessons ?? []} index={index} onGuided={onGuided} />
            ) : s === 'goal' ? (
              <GoalSlide dailyGoal={dailyGoal} onChangeGoal={onChangeGoal} />
            ) : s === 'practice' ? (
              <section className="focus-slide-card practice-slide" aria-labelledby="home-practice-h">
                <h2 id="home-practice-h" className="focus-slide-h">{tr("Practice a previous lesson", "練習之前的課程")}</h2>
                <ul className="practice-list">
                  {practice.rows.map(({ entry: e, pct }) => (
                    <li key={e.id} data-lesson={e.id}>
                      <span className="practice-text">
                        <strong>{tr(`Book ${e.book} · Lesson ${e.lesson}`, `第 ${e.book} 冊 · 第 ${e.lesson} 課`)}</strong>
                        <small><span lang="zh-TW">{e.title.zh}</span> · {e.title.en}</small>
                      </span>
                      {showMastery && <span className="practice-pct" aria-label={tr(`Mastery ${Math.round(pct)} percent`, `熟練度 ${Math.round(pct)}%`)}>{formatPct(pct)}</span>}
                      <button type="button" className="secondary practice-go" onClick={() => onGuided(e.book, e.lesson)}>
                        {tr('Practice', '練習')}<span className="guided-sr">{tr(` lesson: Book ${e.book} lesson ${e.lesson}, `, `：第 ${e.book} 冊第 ${e.lesson} 課，`)}{e.title.en}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {practice.total > practice.rows.length && onSeeAll && (
                  <button type="button" className="practice-all" onClick={onSeeAll}>{tr(`See all ${practice.total} finished lessons`, `查看全部 ${practice.total} 課已完成的課程`)}</button>
                )}
              </section>
            ) : entry && next && (
              <section className="focus-slide-card continue-slide" aria-labelledby="home-continue-h">
                <h2 id="home-continue-h" className="focus-slide-h">{next.resume || next.completed > 0 ? tr('Pick up where you left off', '從上次的地方繼續') : tr('Start here', '從這裡開始')}</h2>
                <p className="continue-where"><strong>{tr(`Book ${entry.book} · Lesson ${entry.lesson}`, `第 ${entry.book} 冊 · 第 ${entry.lesson} 課`)}</strong></p>
                <p className="note small continue-title"><span lang="zh-TW">{entry.title.zh}</span> · {entry.title.en}</p>
                <p className="note small continue-hint">
                  {next.allDone ? tr('All lessons completed. Practice the one you know least. ', '所有課程都完成了。練習你最不熟的那一課。') : ''}
                  {tr(`Lesson ${next.position} of ${next.inBook} in Book ${entry.book}, ${next.completed} completed overall`, `第 ${entry.book} 冊共 ${next.inBook} 課的第 ${next.position} 課，總共完成 ${next.completed} 課`)}
                </p>
                <button
                  type="button" className="primary carousel-continue"
                  onClick={() => {
                    if (next.resume) setResumeIntent(entry.id, 'resume')
                    onGuided(entry.book, entry.lesson)
                  }}
                >
                  {next.resume ? resumeLabel(next.resume) : next.allDone ? BUTTONS.doAgain : next.completed > 0 ? BUTTONS.continue : BUTTONS.start}
                  <span className="guided-sr">{tr(` lesson: Book ${entry.book} lesson ${entry.lesson}, `, `：第 ${entry.book} 冊第 ${entry.lesson} 課，`)}{entry.title.en}</span>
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
                    {BUTTONS.startOver}<span className="guided-sr">{tr(` lesson: Book ${entry.book} lesson ${entry.lesson}`, `：第 ${entry.book} 冊第 ${entry.lesson} 課`)}</span>
                  </button>
                )}
                {suggestion && (
                  <p className="guided-suggest" data-testid="mastery-suggestion">
                    <button type="button" onClick={() => onGuided(suggestion.book, suggestion.lesson)}>{suggestion.text}</button>
                  </p>
                )}
                {offline && <p className="note small">{tr("Needs a connection unless the book is saved offline.", "需要網路，除非這本課本已存成離線。")}</p>}
              </section>
            )}
          </div>
        ))}
      </div>
      {count > 1 && (
        <div className="car-nav">
          <button type="button" className="car-arrow" onClick={() => goTo(at - 1)} disabled={at === 0} aria-label={tr('Previous card', '上一張卡片')}><span aria-hidden="true">‹</span></button>
          <div className="car-dots">
            {slides.map((s, i) => (
              <button key={s} type="button" className="car-dot" aria-label={tr(`Show card ${i + 1} of ${count}`, `顯示第 ${i + 1} 張卡片，共 ${count} 張`)} aria-current={i === at ? 'true' : undefined} onClick={() => goTo(i)}>
                <i aria-hidden="true" />
              </button>
            ))}
          </div>
          <button type="button" className="car-arrow" onClick={() => goTo(at + 1)} disabled={at === count - 1} aria-label={tr('Next card', '下一張卡片')}><span aria-hidden="true">›</span></button>
        </div>
      )}
    </section>
  )
}
