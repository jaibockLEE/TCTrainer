import { lazy, Suspense, useEffect, useState } from 'react'
import { AdminInviteGate } from './components/AdminInviteGate'
import { AppStatus } from './components/AppStatus'
import { Home } from './components/Home'
import { HelpView } from './components/HelpView'
import { FeedbackView } from './components/FeedbackView'
import { InviteNotice } from './components/InviteCard'
import { LandingGate } from './components/Landing'
import { Leaderboard } from './components/Leaderboard'
import { showFriendsTab } from './components/leaderboardModel'
import { Lesson } from './components/Lesson'
import { MoveNotice } from './components/MoveNotice'
import { NotificationPrompt } from './components/NotificationPrompt'
import { ProgressView } from './components/ProgressView'
import { Review } from './components/Review'
import { SentenceBuild } from './components/SentenceBuild'
import { SettingsView } from './components/SettingsView'
import { StreakChip } from './components/StreakChip'
import { useSettingsHistory } from './components/useSettingsHistory'
import { TeachersView } from './components/TeachersView'
import { ToolsView } from './components/ToolsView'
import { FitMain } from './components/FitMain'
import type { StudyCard } from './lib/db'
import type { Exercise } from './lib/exercises'
import { TABS, type SettingsPage, type ToolId } from './lib/labels'
import { useActiveTimer } from './lib/activeTime'
import { useAuth } from './lib/auth'
import { checkDayComplete } from './lib/goal'
import { usePendingInvite } from './lib/invite'
import { syncNotifications } from './lib/notifications'
import { recordLessonTime } from './lib/progress'
import { REQUEST_GUIDE_ID, takeHelpRequest } from './lib/helpGuides'
import { takeTeachersRequest } from './lib/teacher'
import { useSyncBoot } from './lib/syncBoot'
import { routeFor } from './lib/autoUpdate'
import { setUpdateRoute } from './lib/updateSafety'
import { tr } from './lib/i18n'
import type { MoreBatch } from './lib/sessionMix'

const GuidedLesson = lazy(() => import('./components/lesson/GuidedLesson'))

export interface SessionOptions {
  exercise?: Exercise
  /** The next batch for "Keep practicing", leaving out the words finished in this run (components/Review.tsx). */
  onMore?: MoreBatch
  /** Questions per session (lib/sessionSize.ts), so the Speaking sentences fit within it. Undefined: no limit. */
  limit?: number
}

type View =
  | { name: 'home' }
  | { name: 'lesson'; book: number; lesson: number }
  | { name: 'review'; title: string; cards: StudyCard[]; options: SessionOptions; back: View }
  | { name: 'guided'; book: number; lesson: number; back: View }
  | { name: 'sentences'; back: View }
  | { name: 'progress' }
  | { name: 'settings'; page?: SettingsPage }
  | { name: 'friends' }
  | { name: 'tools'; tool?: ToolId }
  | { name: 'help'; back: View; guide?: string }
  | { name: 'teachers'; back: View }
  | { name: 'feedback'; back: View }

/**
 * Counts active time in the guided-lesson view toward today's goal: saves it
 * every ~30 s and when the page is hidden, and re-checks the day when the
 * student leaves (a lesson left after enough time still completes the day).
 */
function LessonTimer() {
  useActiveTimer(async (ms, final) => {
    await recordLessonTime(ms)
    if (final) await checkDayComplete()
  })
  return null
}

/** First launch shows the welcome screen (components/Landing.tsx); otherwise this is just the app. */
export default function App() {
  return <LandingGate><AppMain /></LandingGate>
}

function AppMain() {
  const [view, setView] = useState<View>(() => (takeHelpRequest() ? { name: 'help', back: { name: 'home' } } : takeTeachersRequest() ? { name: 'teachers', back: { name: 'home' } } : { name: 'home' }))
  // Remounting Home after a session refreshes its counts.
  const [homeKey, setHomeKey] = useState(0)
  // The Friends tab exists only when the server has the leaderboard on and the learner is signed in.
  const auth = useAuth()
  const friends = showFriendsTab(auth.config.leaderboard, auth.status)

  // A pending group invite opens the Friends tab, where the "Join this group" card is.
  const invite = usePendingInvite()
  useEffect(() => { if (invite && friends) setView({ name: 'friends' }) }, [invite, friends])

  // A Settings page (or Help opened from one) holds one history entry: the phone's Back button returns to the Settings list.
  const settingsOpen = (view.name === 'settings' && !!view.page) || (view.name === 'help' && view.back.name === 'settings' && !!view.back.page)
  useSettingsHistory(settingsOpen, () => setView({ name: 'settings' }))
  // A Help guide page holds its own entry on top: Back returns to the list of guides (not out of Help).
  const guideOpen = view.name === 'help' && !!view.guide
  useSettingsHistory(guideOpen, () => setView((v) => (v.name === 'help' ? { name: 'help', back: v.back } : v)), 'tctHelpGuide')

  // An open tool (the Dictionary) holds one entry too: Back returns to the Tools list.
  useSettingsHistory(view.name === 'tools' && !!view.tool, () => setView({ name: 'tools' }), 'tctTool')

  // The automatic update waits for a quiet screen (lib/autoUpdate.ts).
  useEffect(() => { setUpdateRoute(routeFor(view)); return () => setUpdateRoute('other') }, [view])
  // Each screen opens at the top rather than where the last one was scrolled to.
  useEffect(() => { window.scrollTo(0, 0) }, [view])
  // Tell the reminder server this device is still in use (and today's progress).
  useEffect(() => { syncNotifications() }, [])
  // Optional account: start/stop the sync engine with the session (does nothing when accounts are off).
  useSyncBoot()

  // The Study tab covers the home screen and everything opened from it (a lesson page); Friends only when that tab exists.
  const studyActive = view.name !== 'settings' && view.name !== 'help' && view.name !== 'teachers' && view.name !== 'progress' && view.name !== 'tools' && !(view.name === 'friends' && friends)
  const start = (title: string, cards: StudyCard[], options: SessionOptions = {}) =>
    setView((back) => ({ name: 'review', title, cards, options, back }))

  if (view.name === 'guided') {
    return (
      <main className="app guided-app">
        <AppStatus />
        <LessonTimer />
        <Suspense fallback={<p className="note">Loading…</p>}>
          <GuidedLesson book={view.book} lesson={view.lesson} onDone={() => { setHomeKey((k) => k + 1); setView(view.back) }} />
        </Suspense>
      </main>
    )
  }

  if (view.name === 'sentences') {
    return (
      <FitMain className="app guided-app" area="sentences">
        <AppStatus />
        <SentenceBuild onDone={() => { setHomeKey((k) => k + 1); setView(view.back) }} />
      </FitMain>
    )
  }

  if (view.name === 'review') {
    return (
      <FitMain className="app practice-app" area="practice">
        <AppStatus />
        <Review title={view.title} cards={view.cards} exercise={view.options.exercise} onMore={view.options.onMore} limit={view.options.limit} onDone={() => { setHomeKey((k) => k + 1); setView(view.back) }} />
      </FitMain>
    )
  }

  return (
    <div className="app fit">
      <AppStatus />
      <MoveNotice />
      <InviteNotice />
      <AdminInviteGate onSignIn={() => setView({ name: 'settings', page: 'account' })} onOpenFriends={() => setView(friends ? { name: 'friends' } : { name: 'home' })} />
      <NotificationPrompt />
      <header className="top top-row">
        <h1><span className="brand-mark">TC</span> Trainer</h1>
        {view.name === 'home' && <button type="button" className="pv-link help-link" onClick={() => setView((back) => ({ name: 'help', back }))}>{tr('Help', '說明')}</button>}
        {view.name === 'home' && <button type="button" className="pv-link help-link feedback-link" onClick={() => setView((back) => ({ name: 'feedback', back }))}>{tr('Feedback', '意見')}</button>}
        {(view.name === 'home' || (view.name === 'friends' && !friends)) && <StreakChip key={homeKey} />}
      </header>
      <main>
        {(view.name === 'home' || (view.name === 'friends' && !friends)) && (
          <Home key={homeKey} onSentences={() => setView((back) => ({ name: 'sentences', back }))} onOpenProgress={() => setView({ name: 'progress' })} onOpenSettings={() => setView({ name: 'settings' })} onOpenFeedback={() => setView((back) => ({ name: 'feedback', back }))} onStart={start} onOpenLesson={(book, lesson) => setView({ name: 'lesson', book, lesson })} onGuided={(book, lesson) => setView((back) => ({ name: 'guided', book, lesson, back }))} />
        )}
        {view.name === 'lesson' && (
          <Lesson key={`${view.book}-${view.lesson}-${homeKey}`} book={view.book} lesson={view.lesson} onStart={start} onGuided={(book, lesson) => setView((back) => ({ name: 'guided', book, lesson, back }))} onBack={() => setView({ name: 'home' })} />
        )}
        {view.name === 'progress' && <ProgressView onOpenSettings={() => setView({ name: 'settings' })} />}
        {view.name === 'friends' && friends && <Leaderboard navToken={view} onGuided={(book, lesson) => setView((back) => ({ name: 'guided', book, lesson, back }))} onOpenTeachers={() => setView((back) => ({ name: 'help', back, guide: REQUEST_GUIDE_ID }))} />}
        {view.name === 'tools' && <ToolsView tool={view.tool} onTool={(tool) => setView({ name: 'tools', tool })} />}
        {view.name === 'settings' && <SettingsView page={view.page} onPage={(page) => setView({ name: 'settings', page })} onOpenHelp={() => setView((back) => ({ name: 'help', back }))} onOpenTeachers={() => setView((back) => ({ name: 'teachers', back }))} />}
        {view.name === 'feedback' && <FeedbackView onBack={() => setView(view.back)} />}
        {view.name === 'help' && <HelpView guideId={view.guide} onGuide={(guide) => setView({ name: 'help', back: view.back, guide })} onBack={() => setView(view.back)}onOpenTeachers={() => setView((back) => ({ name: 'teachers', back }))} />}
        {view.name === 'teachers' && <TeachersView onBack={() => setView(view.back)} onOpenFriends={() => setView({ name: 'friends' })} onOpenHelp={() => setView((back) => ({ name: 'help', back }))} onOpenGuide={(guide) => setView((back) => ({ name: 'help', back, guide }))} />}
      </main>
      <nav className={`tabs${friends ? ' tabs-5' : ''}`} aria-label={tr('Main', '主選單')}>
        <button className={studyActive ? 'active' : ''} aria-current={studyActive ? 'page' : undefined} onClick={() => setView({ name: 'home' })}>{TABS.study}</button>
        <button className={view.name === 'progress' ? 'active' : ''} aria-current={view.name === 'progress' ? 'page' : undefined} onClick={() => setView({ name: 'progress' })}>{TABS.progress}</button>
        {friends && <button className={view.name === 'friends' ? 'active' : ''} aria-current={view.name === 'friends' ? 'page' : undefined} onClick={() => setView({ name: 'friends' })}>{TABS.friends}</button>}
        <button className={view.name === 'tools' ? 'active' : ''} aria-current={view.name === 'tools' ? 'page' : undefined} onClick={() => setView({ name: 'tools' })}>{TABS.tools}</button>
        <button className={view.name === 'settings' || view.name === 'help' || view.name === 'teachers' ? 'active' : ''} aria-current={view.name === 'settings' || view.name === 'help' || view.name === 'teachers' ? 'page' : undefined} onClick={() => setView({ name: 'settings' })}>{TABS.settings}</button>
      </nav>
    </div>
  )
}
