import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../lib/auth'
import { tr } from '../lib/i18n'
import { listRuns } from '../lib/lesson/resume'
import { hasStudyData, isExistingUser, readIntroDone, shouldShowIntro, writeIntroDone } from '../lib/intro'
import { markLandingShown, readLandingChoice, readShownThisSession, writeLandingChoice, type LandingChoice } from '../lib/landing'
import { clearPendingInvite, usePendingInvite } from '../lib/invite'
import { requestHelp } from '../lib/helpGuides'
import { requestTeachersPage } from '../lib/teacher'
import { Onboarding } from './Onboarding'
import './landing.css'

function useOnline(): boolean {
  const [on, setOn] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false)
    addEventListener('online', up); addEventListener('offline', down)
    return () => { removeEventListener('online', up); removeEventListener('offline', down) }
  }, [])
  return on
}

/**
 * Shows the first-launch intro once for a new learner (or the short invite screen for a signed-out visitor with an invite
 * link), then the app. Everything else passes straight through. What counts as "new" is lib/intro.ts (shouldShowIntro).
 */
export function LandingGate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const [choice, setChoice] = useState<LandingChoice | null>(() => readLandingChoice())
  const [introDone, setIntroDone] = useState(() => readIntroDone())
  // undefined = still checking; only looked up while the intro could still show.
  const needLookups = choice === null && !introDone
  const [savedRun, setSavedRun] = useState<boolean | undefined>(needLookups ? undefined : false)
  const [progress, setProgress] = useState<boolean | undefined>(needLookups ? undefined : false)
  const [, setTick] = useState(0)
  const dismissed = useRef(false)
  const invite = usePendingInvite() !== null
  const online = useOnline()

  useEffect(() => {
    if (!needLookups) return
    let live = true
    listRuns().then((m) => { if (live) setSavedRun(m.size > 0) }, () => { if (live) setSavedRun(false) })
    hasStudyData().then((has) => { if (live) setProgress(has) })
    return () => { live = false }
  }, [needLookups])

  const signedIn = auth.status === 'signed-in' || auth.status === 'expired'
  const resolved = auth.status !== 'loading' && savedRun !== undefined && progress !== undefined
  const show = (needLookups || invite) && !dismissed.current && shouldShowIntro({
    accountsEnabled: auth.config.accounts, authResolved: resolved, signedIn, landingChoice: choice, introDone, invite, online,
    hasSavedRun: savedRun === true, hasProgress: progress === true, shownThisSession: readShownThisSession(),
  })

  // An existing user (any local progress, a saved run, signed in) is never new: remember it quietly so this is not looked up again.
  useEffect(() => {
    if (!resolved || introDone) return
    if (isExistingUser({ signedIn, landingChoice: choice, hasSavedRun: savedRun === true, hasProgress: progress === true })) { writeIntroDone(); setIntroDone(true) }
  }, [resolved, introDone, signedIn, choice, savedRun, progress])
  // Signed in (here or earlier): remember it so this never shows again.
  useEffect(() => {
    if (choice === null && auth.status === 'signed-in') { writeLandingChoice('signed-in'); setChoice('signed-in') }
  }, [auth.status, choice])
  useEffect(() => {
    if (!show) return
    markLandingShown()
    if (invite) writeIntroDone() // any invite visit counts as having seen the intro
  }, [show, invite])

  // Skipping sign-in also drops the invite (the link in the message still works later); signing in keeps it for the join card.
  const choose = (c: LandingChoice, then?: 'help' | 'teachers') => {
    dismissed.current = true
    if (c === 'skipped') clearPendingInvite()
    if (then === 'help') requestHelp()
    if (then === 'teachers') requestTeachersPage()
    writeLandingChoice(c)
    writeIntroDone()
    setChoice(c); setIntroDone(true); setTick((n) => n + 1)
  }
  const restored = () => { writeIntroDone(); location.reload() }

  // Hand focus to the app's main region when the screen goes away.
  const wasShown = useRef(false)
  useEffect(() => {
    if (show) { wasShown.current = true; return }
    if (wasShown.current) {
      wasShown.current = false
      const m = document.querySelector<HTMLElement>('main')
      if (m) { m.tabIndex = -1; m.focus({ preventScroll: true }) }
    }
  }, [show])

  if (show) return <Onboarding mode="first" accounts={auth.config.accounts} online={online} invited={invite} onChoose={choose} onRestored={restored} />
  // A new learner waits for the answers (a few seconds at most) rather than seeing the app flash and be replaced.
  if (needLookups && !resolved) return <p className="note landing-wait" role="status">{tr('Loading…', '載入中…')}</p>
  return <>{children}</>
}
