import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../lib/auth'
import { listRuns } from '../lib/lesson/resume'
import {
  markLandingShown, readLandingChoice, readShownThisSession, shouldShowLanding, writeLandingChoice, type LandingChoice,
} from '../lib/landing'
import { clearPendingInvite, usePendingInvite } from '../lib/invite'
import { requestHelp } from '../lib/helpGuides'
import { SignIn } from './AccountPanel'
import './account.css'
import './landing.css'

/** The welcome screen. Sign-in is the Settings > Account form itself (SignIn), not a copy of it. */
function Landing({ onChoose, invited }: { onChoose: (c: LandingChoice) => void; invited: boolean }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { headingRef.current?.focus() }, [])
  return (
    <main className="landing" aria-labelledby="landing-h">
      <h1 id="landing-h" tabIndex={-1} ref={headingRef}><span className="brand-mark">TC</span> Welcome to TC Trainer</h1>
      {/* Deliberately generic: the group's name is not revealed before the learner has signed in. */}
      {invited && (
        <div className="landing-invite" role="status">
          <p><strong>You've been invited to join a group.</strong></p>
          <p>Sign in or make a free account below, then you can join with one tap.</p>
        </div>
      )}
      <p>Learn Traditional Chinese at your own pace. The app works fully without an account.</p>
      <p>If you make a free account you get:</p>
      <ul>
        <li>Your progress saved and available on all your devices.</li>
        <li>An optional friends leaderboard.</li>
      </ul>
      <p className="note small">Accounts are for ages 13 and up; we will ask you to confirm that when you sign in. We only use your email to send you a sign-in code.</p>
      <div className="account landing-signin">
        <SignIn onDone={() => onChoose('signed-in')} />
      </div>
      <div className="landing-skip">
        <button type="button" className="secondary" onClick={() => onChoose('skipped')}>Continue without an account</button>
        <p className="note small">You can sign in any time later in Settings, under Account.</p>
        <button type="button" className="secondary landing-help" onClick={() => { requestHelp(); onChoose('skipped') }}>Help and guides</button>
      </div>
    </main>
  )
}

/** Shows the landing screen once for a new learner, then the app. Everything else passes straight through. */
export function LandingGate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const [choice, setChoice] = useState<LandingChoice | null>(() => readLandingChoice())
  // undefined = still checking for a saved run; only looked up while the screen could still show.
  const [savedRun, setSavedRun] = useState<boolean | undefined>(choice === null ? undefined : false)
  const dismissed = useRef(false)
  const invite = usePendingInvite() !== null

  useEffect(() => {
    if (choice !== null) return
    let live = true
    listRuns().then((m) => { if (live) setSavedRun(m.size > 0) }, () => { if (live) setSavedRun(false) })
    return () => { live = false }
  }, [choice])

  const signedIn = auth.status === 'signed-in' || auth.status === 'expired'
  const resolved = auth.status !== 'loading' && savedRun !== undefined
  const show = (choice === null || invite) && !dismissed.current && shouldShowLanding({
    accountsEnabled: auth.config.accounts, authResolved: resolved, signedIn, choice, invite,
    online: typeof navigator === 'undefined' || navigator.onLine !== false, hasSavedRun: savedRun === true,
    shownThisSession: readShownThisSession(),
  })

  // Signed in (here or earlier): remember it so this never shows again.
  useEffect(() => {
    if (choice === null && auth.status === 'signed-in') { writeLandingChoice('signed-in'); setChoice('signed-in') }
  }, [auth.status, choice])
  useEffect(() => { if (show) markLandingShown() }, [show])

  // Skipping sign-in also drops the invite (the link in the message still works later); signing in keeps it for the join card.
  const choose = (c: LandingChoice) => { dismissed.current = true; if (c === 'skipped') clearPendingInvite(); writeLandingChoice(c); setChoice(c) }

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

  if (show) return <Landing onChoose={choose} invited={invite} />
  // A new learner waits for the config answer (a few seconds at most) rather than seeing the app flash and be replaced.
  if (choice === null && !resolved) return <p className="note landing-wait" role="status">Loading…</p>
  return <>{children}</>
}
