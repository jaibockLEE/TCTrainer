import { useEffect, useReducer, useRef, useState } from 'react'
import {
  confirmDelete, dismissExpired, requestCode, revokeDevice, signOut, signOutAll, startDelete, useAuth, useSyncStatus, verifyCode,
  type AuthState, type SyncStatus,
} from '../lib/auth'
import {
  CODE_LENGTH, COPY, cleanCode, codeComplete, deleteReducer, errorCopy, flowReducer, initialDelete, initialFlow,
  isEmail, lastUsedText, secondsLeft,
} from './accountModel'
import './account.css'

const SYNC_TEXT: Record<SyncStatus['state'], string> = {
  off: 'Sync is not turned on yet',
  idle: 'Up to date',
  syncing: 'Syncing',
  paused: 'Sync paused. Your progress is safe on this device',
  error: "Sync isn't working right now. Your progress is safe on this device",
}

function Problem({ children }: { children: string }) {
  if (!children) return null
  return <p className="acct-error" role="alert"><span aria-hidden="true">! </span>{children}</p>
}

/** Optional accounts. Renders nothing at all unless the server says accounts are on. */
export function AccountPanel() {
  const auth = useAuth()
  const [notice, setNotice] = useState('')
  const [wantSignIn, setWantSignIn] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [signedInTick, setSignedInTick] = useState(0)

  // After signing in, the form the learner was in is gone: move focus to the section heading.
  useEffect(() => { if (signedInTick) headingRef.current?.focus() }, [signedInTick])

  if (!auth.config.accounts) return null

  const signedIn = auth.status === 'signed-in'
  const expired = auth.status === 'expired'
  return (
    <section className="account" aria-labelledby="account-h" data-status={auth.status}>
      <h3 id="account-h" tabIndex={-1} ref={headingRef}>Account</h3>
      <p className="note acct-notice" role="status" aria-live="polite">{notice}</p>
      {auth.status === 'loading' && <p className="note">Checking your account...</p>}
      {expired && !wantSignIn && (
        <div className="acct-banner" role="status">
          <p><strong>Sign in again to keep syncing.</strong> Your progress on this device is safe and unchanged.</p>
          <div className="buttons">
            <button type="button" className="primary" onClick={() => setWantSignIn(true)}>Sign in again</button>
            <button type="button" className="secondary" onClick={dismissExpired}>Not now</button>
          </div>
        </div>
      )}
      {(auth.status === 'signed-out' || (expired && wantSignIn)) && (
        <SignIn onDone={() => { setSignedInTick((n) => n + 1); setWantSignIn(false); setNotice('You are signed in.') }} />
      )}
      {signedIn && <SignedIn auth={auth} say={setNotice} />}
      <details className="acct-store">
        <summary>What we store</summary>
        <ul>
          <li>Your email address, to sign you in.</li>
          <li>The progress and settings you sync.</li>
          <li>Your leaderboard nickname and weekly score, only if you join a leaderboard.</li>
        </ul>
        <p className="note small">We never store your name or birth date. You can delete everything here at any time.</p>
      </details>
    </section>
  )
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [flow, dispatch] = useReducer(flowReducer, initialFlow)
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState(false)
  const [code, setCode] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [pending, setPending] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [info, setInfo] = useState('')
  const codeRef = useRef<HTMLInputElement>(null)
  const lastTried = useRef('')

  useEffect(() => {
    if (flow.step !== 'code') return
    codeRef.current?.focus()
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [flow.step])

  const send = async (confirm13: boolean) => {
    setPending(true)
    const res = await requestCode(email.trim(), confirm13)
    setPending(false)
    if (!res.ok) { dispatch({ type: 'sendFailed', kind: res.kind }); return false }
    setNow(Date.now())
    dispatch({ type: 'codeSent', email: email.trim(), at: Date.now(), confirm13 })
    setCode('')
    lastTried.current = ''
    return true
  }

  const submitEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pending) return
    if (!isEmail(email)) { setEmailError(true); return }
    setEmailError(false)
    setInfo('')
    await send(false)
  }

  const verify = async (value: string) => {
    setPending(true)
    const res = await verifyCode(flow.email, value)
    setPending(false)
    if (res.ok) { onDone(); return }
    dispatch({ type: 'verifyFailed', kind: res.kind })
    setCode('')
    lastTried.current = ''
    codeRef.current?.focus()
  }

  // Auto-submit the moment six digits are in (typed, pasted or filled from the email by the keyboard).
  useEffect(() => {
    if (flow.step === 'code' && codeComplete(code) && !pending && lastTried.current !== code) {
      lastTried.current = code
      void verify(code)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, flow.step])

  const wait = secondsLeft(flow.resendAt, now)
  const resend = async () => {
    setInfo('')
    if (await send(flow.confirm13)) setInfo('A new code is on its way.')
  }
  const different = () => { dispatch({ type: 'changeEmail' }); setCode(''); setAgreed(false); setInfo(''); setEmailError(false) }

  if (flow.step === 'age') {
    return (
      <form className="acct-form" onSubmit={async (e) => { e.preventDefault(); if (agreed && !pending) await send(true) }}>
        <p>One more thing before we make your account.</p>
        <label className="acct-check">
          <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
          <span>I confirm I am 13 or older</span>
        </label>
        <p className="note small">We don't ask for your birth date. We will email you a new code to finish.</p>
        <Problem>{errorCopy(flow.error)}</Problem>
        <div className="buttons">
          <button type="submit" className="primary" disabled={!agreed || pending}>{pending ? 'Sending...' : 'Continue'}</button>
          <button type="button" className="secondary" onClick={different}>Use a different email</button>
        </div>
      </form>
    )
  }

  if (flow.step === 'code') {
    return (
      <form className="acct-form" onSubmit={(e) => { e.preventDefault(); if (codeComplete(code) && !pending) { lastTried.current = code; void verify(code) } }}>
        <p>We sent a {CODE_LENGTH}-digit code to <strong>{flow.email}</strong>. It works for 10 minutes.</p>
        <label className="acct-field">
          <span>Code from your email</span>
          <input
            ref={codeRef} className="acct-code" value={code} onChange={(e) => setCode(cleanCode(e.target.value))}
            autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]*" maxLength={CODE_LENGTH}
            aria-describedby="acct-code-help" readOnly={pending}
          />
        </label>
        <p id="acct-code-help" className="note small">Check your spam folder if it doesn't arrive. We sign you in as soon as all {CODE_LENGTH} digits are in.</p>
        <Problem>{errorCopy(flow.error)}</Problem>
        {info && <p className="note" role="status">{info}</p>}
        <div className="buttons">
          <button type="submit" className="primary" disabled={!codeComplete(code) || pending}>{pending ? 'Checking...' : 'Sign in'}</button>
          <button type="button" className="secondary" disabled={wait > 0 || pending} onClick={resend}>
            {wait > 0 ? `Resend code in ${wait}s` : 'Resend code'}
          </button>
          <button type="button" className="secondary" onClick={different}>Use a different email</button>
        </div>
        <p className="visually-hidden" aria-live="polite">{wait === 0 && flow.resendAt !== null ? 'You can ask for a new code now.' : ''}</p>
      </form>
    )
  }

  return (
    <form className="acct-form" onSubmit={submitEmail} noValidate>
      <p>Optional. Sign in with your email to keep your progress safe and use it on other devices. Nothing changes if you don't.</p>
      <label className="acct-field">
        <span>Email address</span>
        <input
          type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email"
          autoCapitalize="none" spellCheck={false} aria-invalid={emailError} aria-describedby={emailError ? 'acct-email-err' : undefined}
        />
      </label>
      {emailError && <p id="acct-email-err" className="acct-error" role="alert"><span aria-hidden="true">! </span>{COPY.email}</p>}
      <Problem>{errorCopy(flow.error)}</Problem>
      <div className="buttons">
        <button type="submit" className="primary" disabled={pending}>{pending ? 'Sending...' : 'Send code'}</button>
      </div>
    </form>
  )
}

function SignedIn({ auth, say }: { auth: AuthState; say: (s: string) => void }) {
  const sync = useSyncStatus()
  const [now] = useState(() => Date.now())
  const out = async (all: boolean) => {
    const res = await (all ? signOutAll() : signOut())
    if (res.ok || res.kind === 'unauthorised') say(`You are signed out${all ? ' of all devices' : ''}. Your study data on this device is unchanged.`)
  }
  const remove = async (id: string, label: string) => {
    const res = await revokeDevice(id)
    if (res.ok) say(`${label || 'That device'} was signed out.`)
  }
  return (
    <div className="acct-signed">
      <p>Signed in as <strong>{auth.email}</strong></p>
      <p className="acct-chip" data-state={sync.state}><span aria-hidden="true">{sync.state === 'off' ? '-' : '*'}</span> {SYNC_TEXT[sync.state]}</p>
      <Problem>{auth.error ? errorCopy(auth.error) : ''}</Problem>

      <h4>Your devices</h4>
      {auth.devices?.length ? (
        <ul className="acct-devices">
          {auth.devices.map((d) => (
            <li key={d.id}>
              <div>
                <strong>{d.label || 'Unknown device'}</strong>{d.current && <>{' '}<span className="acct-badge">This device</span></>}
                <div className="note small">Last used {lastUsedText(d.lastUsed, now)}</div>
              </div>
              <button type="button" className="secondary" disabled={auth.busy} onClick={() => remove(d.id, d.label)}
                aria-label={d.current ? 'Sign out this device' : `Remove ${d.label || 'unknown device'}`}>
                {d.current ? 'Sign out this device' : 'Remove'}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="note">{auth.devices ? 'No devices to show.' : 'Loading devices...'}</p>}

      <div className="buttons">
        <button type="button" className="secondary" disabled={auth.busy} onClick={() => out(false)}>Sign out</button>
        <button type="button" className="secondary" disabled={auth.busy} onClick={() => out(true)}>Sign out of all devices</button>
        <button type="button" className="secondary" disabled aria-describedby="acct-export-note">Export my data</button>
      </div>
      <p id="acct-export-note" className="note small">Export my data: coming soon. For now, "Download a backup" below saves everything on this device.</p>

      <DeleteAccount say={say} />
    </div>
  )
}

function DeleteAccount({ say }: { say: (s: string) => void }) {
  const [d, dispatch] = useReducer(deleteReducer, initialDelete)
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const codeRef = useRef<HTMLInputElement>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (d.step === 'code') codeRef.current?.focus() }, [d.step])

  const sendCode = async () => {
    setPending(true)
    const res = await startDelete()
    setPending(false)
    if (res.ok) { dispatch({ type: 'codeSent' }); say('We emailed you a code to confirm.') } else dispatch({ type: 'failed', kind: res.kind })
  }
  const confirm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!codeComplete(code) || pending) return
    setPending(true)
    const res = await confirmDelete(code)
    setPending(false)
    if (res.ok) { say('Your account was deleted. Your study data on this device is unchanged.'); return }
    dispatch({ type: 'failed', kind: res.kind })
    setCode('')
    codeRef.current?.focus()
  }
  const cancel = () => { dispatch({ type: 'cancel' }); setCode(''); setTimeout(() => btnRef.current?.focus(), 0) }

  if (d.step === 'idle') {
    return <div className="buttons acct-delete"><button ref={btnRef} type="button" className="danger" onClick={() => dispatch({ type: 'open' })}>Delete my account</button></div>
  }
  return (
    <div className="acct-delete" role="group" aria-label="Delete my account">
      <p><strong>Delete my account</strong></p>
      <p>This permanently deletes your email address, your synced progress and settings, and your leaderboard nickname and scores from our server. It can't be undone.</p>
      <p>The study data stored on your devices stays where it is. You can keep studying, signed out.</p>
      {d.step === 'explain' ? (
        <>
          <Problem>{errorCopy(d.error)}</Problem>
          <div className="buttons">
            <button type="button" className="danger" disabled={pending} onClick={sendCode}>{pending ? 'Sending...' : 'Send me a code'}</button>
            <button type="button" className="secondary" onClick={cancel}>Keep my account</button>
          </div>
        </>
      ) : (
        <form onSubmit={confirm} className="acct-form">
          <label className="acct-field">
            <span>Code from your email</span>
            <input
              ref={codeRef} className="acct-code" value={code} onChange={(e) => setCode(cleanCode(e.target.value))}
              autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]*" maxLength={CODE_LENGTH} readOnly={pending}
            />
          </label>
          <Problem>{errorCopy(d.error)}</Problem>
          <div className="buttons">
            <button type="submit" className="danger" disabled={!codeComplete(code) || pending}>{pending ? 'Deleting...' : 'Delete my account for good'}</button>
            <button type="button" className="secondary" onClick={cancel}>Keep my account</button>
          </div>
        </form>
      )}
    </div>
  )
}
