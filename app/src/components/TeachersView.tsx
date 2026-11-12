import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { TEACHER_ACCESS as T } from '../lib/labels'
import { REQUEST_GUIDE_ID } from '../lib/helpGuides'
import { useIsTeacher } from '../lib/useIsTeacher'
import { SignIn } from './AccountPanel'
import './account.css'
import './help.css'
import './teachers.css'

/**
 * "For teachers": what a teacher can do, the steps to get access, and links to the Teacher guide (teachers only; everyone else gets the guide on how to ask for access) and Help. Works signed out
 * (the button opens the normal sign-in form right here) and signed in (the next step is on the Friends tab).
 * Heading order: the app's h1, then this page's h2, then h3 for each part.
 */
export function TeachersView({ onBack, onOpenFriends, onOpenHelp, onOpenGuide }: { onBack: () => void; onOpenFriends?: () => void; onOpenHelp?: () => void; onOpenGuide?: (id: string) => void }) {
  const auth = useAuth()
  const [signing, setSigning] = useState(false)
  const headRef = useRef<HTMLHeadingElement>(null)
  const formHead = useRef<HTMLHeadingElement>(null)
  useEffect(() => { headRef.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { if (signing) formHead.current?.focus() }, [signing])

  const signedIn = auth.status === 'signed-in'
  const canSignIn = auth.config.accounts && !signedIn && auth.status !== 'loading'
  const isTeacher = useIsTeacher()

  return (
    <section className="teachers panel" aria-labelledby="teachers-h">
      <div className="page-head">
        <button type="button" className="secondary help-back teachers-back" onClick={onBack}>‹ {T.back}</button>
        <h2 id="teachers-h" tabIndex={-1} ref={headRef}>{T.pageTitle}</h2>
      </div>
      <p>{T.pageLead}</p>

      <h3>{T.canDoHeading}</h3>
      <ul className="teachers-can">{T.canDo.map((t) => <li key={t}>{t}</li>)}</ul>

      <h3>{T.stepsHeading}</h3>
      <ol className="teachers-steps">
        {T.steps.map((s, i) => (
          <li key={s.title}><span className="n" aria-hidden="true">{i + 1}</span><span><b>{s.title}</b><small>{s.detail}</small></span></li>
        ))}
      </ol>

      {signedIn && (
        <div className="teachers-signin">
          <p>{isTeacher ? T.alreadyTeacher : T.signedInLead}</p>
          {onOpenFriends && auth.config.leaderboard
            ? <div className="buttons"><button type="button" className="primary" onClick={onOpenFriends}>{T.openFriends}</button></div>
            : <p className="note">{T.noFriends}</p>}
        </div>
      )}
      {canSignIn && !signing && (
        <div className="buttons teachers-signin"><button type="button" className="primary" onClick={() => setSigning(true)}>{T.signInButton}</button></div>
      )}
      {canSignIn && signing && (
        <div className="teachers-signin account">
          <h3 tabIndex={-1} ref={formHead}>Sign in with email</h3>
          <p className="note">We only use your email to send you a sign-in code. Accounts are for ages 13 and up; we will ask you to confirm that when you sign in.</p>
          <SignIn onDone={() => setSigning(false)} />
        </div>
      )}
      {!auth.config.accounts && auth.status !== 'loading' && <p className="note">{T.accountsOff}</p>}

      <p className="note">{T.privacy}</p>
      <div className="teachers-links">
        {/* UI-level only: the PDF is a public file, so this hides the link for non-teachers, it does not protect the content. */}
        {isTeacher
          ? <a className="help-pdf" href="/help/pdf/teacher-guide.pdf" download>{T.guideLink}</a>
          : onOpenGuide && <button type="button" className="secondary" onClick={() => onOpenGuide(REQUEST_GUIDE_ID)}>{T.requestGuideLink}</button>}
        {onOpenHelp && <button type="button" className="secondary" onClick={onOpenHelp}>{T.helpLink}</button>}
      </div>
    </section>
  )
}
