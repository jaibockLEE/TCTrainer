import { useEffect, useReducer, useRef, useState } from 'react'
import {
  confirmDelete, describeStatus, dismissExpired, requestCode, revokeDevice, signOut, signOutAll, startDelete, useAuth, useSyncStatus, verifyCode,
  type AuthState,
} from '../lib/auth'
import { checkForUpdates, usePwaStatus } from '../lib/pwa'
import { acknowledgeSyncNotice, syncNow } from '../lib/sync'
import { syncBoot, useConflictPhase } from '../lib/syncBoot'
import {
  CODE_LENGTH, COPY, cleanCode, codeComplete, deleteReducer, errorCopy, flowReducer, initialDelete, initialFlow,
  isEmail, lastUsedText, secondsLeft,
} from './accountModel'
import { AdminsSection } from './AdminsSection'
import './account.css'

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
  const phase = useConflictPhase()

  // After signing in, the form the learner was in is gone: move focus to the section heading.
  useEffect(() => { if (signedInTick) headingRef.current?.focus() }, [signedInTick])

  if (!auth.config.accounts) return null

  const signedIn = auth.status === 'signed-in'
  const expired = auth.status === 'expired'
  return (
    <section className="account" aria-labelledby="account-h" data-status={auth.status}>
      <h3 id="account-h" tabIndex={-1} ref={headingRef}>{signedIn ? 'Your account' : 'Sign in'}</h3>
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
      {signedIn && (phase.step === 'idle' ? <SignedIn auth={auth} say={setNotice} /> : <SyncConflict phase={phase} />)}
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

export function SignIn({ onDone }: { onDone: () => void }) {
  const [flow, dispatch] = useReducer(flowReducer, initialFlow)
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState(false)
  const [code, setCode] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [ageError, setAgeError] = useState(false)
  const [done, setDone] = useState(false)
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

  // The 13+ tick is asked on the email form, so every code request carries it (it reveals nothing about the address).
  const send = async () => {
    setPending(true)
    const res = await requestCode(email.trim(), true)
    setPending(false)
    if (!res.ok) { dispatch({ type: 'sendFailed', kind: res.kind }); return false }
    setNow(Date.now())
    // flow.confirm13 stays false here: it means "verify must carry the tick", which only the fallback sets.
    dispatch({ type: 'codeSent', email: email.trim(), at: Date.now() })
    setCode('')
    lastTried.current = ''
    return true
  }

  const submitEmail = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pending) return
    const badEmail = !isEmail(email)
    setEmailError(badEmail)
    setAgeError(!agreed)
    if (badEmail || !agreed) return
    setInfo('')
    await send()
  }

  const verify = async (value: string, confirm13 = flow.confirm13) => {
    setPending(true)
    const res = await verifyCode(flow.email, value, confirm13)
    setPending(false)
    if (res.ok) { setDone(true); onDone(); return }
    dispatch({ type: 'verifyFailed', kind: res.kind, at: Date.now() })
    // Only a wrong code is cleared. After age_required or a network/server problem the digits stay, so retrying is one tap.
    if (res.kind === 'bad_code') { setCode(''); lastTried.current = ''; codeRef.current?.focus() }
  }

  // Fallback: the server wants the tick for a new account. Verify the SAME code again with it; never email another one.
  const tickAge = (checked: boolean) => {
    if (!checked || pending) return
    dispatch({ type: 'ageTicked' })
    if (codeComplete(code)) void verify(code, true)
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
    if (await send()) setInfo('A new code is on its way.')
  }
  const different = () => { dispatch({ type: 'changeEmail' }); setCode(''); setAgreed(false); setAgeError(false); setInfo(''); setEmailError(false) }

  if (done) return <p className="note" role="status">Signed in.</p>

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
        <p id="acct-code-help" className="note small">{COPY.noEmail} We sign you in as soon as all {CODE_LENGTH} digits are in.</p>
        {flow.needAge && (
          <>
            <p className="note" role="status">{COPY.ageNeeded}</p>
            <label className="acct-check">
              <input type="checkbox" checked={flow.confirm13} disabled={pending} onChange={(e) => tickAge(e.target.checked)} />
              <span>I am 13 or older</span>
            </label>
          </>
        )}
        <Problem>{errorCopy(flow.error, flow.issue)}</Problem>
        {info && <p className="note" role="status">{info}</p>}
        <div className="buttons">
          <button type="submit" className="primary" disabled={!codeComplete(code) || pending || flow.needAge}>{pending ? 'Checking...' : 'Sign in'}</button>
          <button type="button" className="secondary" disabled={wait > 0 || pending} onClick={resend}>
            {wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}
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
      <label className="acct-check">
        <input
          type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); if (e.target.checked) setAgeError(false) }}
          aria-invalid={ageError} aria-describedby={ageError ? 'acct-age-err' : undefined}
        />
        <span>I am 13 or older</span>
      </label>
      {ageError && <p id="acct-age-err" className="acct-error" role="alert"><span aria-hidden="true">! </span>{COPY.age}</p>}
      <Problem>{errorCopy(flow.error)}</Problem>
      <div className="buttons">
        <button type="submit" className="primary" disabled={pending}>{pending ? 'Sending...' : 'Send code'}</button>
      </div>
    </form>
  )
}

/** This device holds progress from a different account: nothing syncs until the learner chooses. */
function SyncConflict({ phase }: { phase: { step: 'choose' | 'confirm-fresh' } }) {
  const [pending, setPending] = useState(false)
  const headRef = useRef<HTMLParagraphElement>(null)
  useEffect(() => { headRef.current?.focus() }, [phase.step])
  const decide = async (d: 'merge-into-this-account' | 'start-fresh-on-this-device') => {
    setPending(true)
    await syncBoot.decide(d)
    setPending(false)
  }
  if (phase.step === 'confirm-fresh') {
    return (
      <div className="acct-conflict" role="group" aria-label="Start fresh on this device">
        <p tabIndex={-1} ref={headRef}><strong>Erase the study progress on this device?</strong></p>
        <p>The study progress stored on <strong>this device</strong> will be erased. Your settings are kept, and the other account's data in the cloud is not touched.</p>
        <div className="buttons">
          <button type="button" className="danger" disabled={pending} onClick={() => decide('start-fresh-on-this-device')}>
            {pending ? 'Working...' : 'Erase progress on this device'}
          </button>
          <button type="button" className="secondary" disabled={pending} onClick={() => syncBoot.back()}>Go back</button>
        </div>
      </div>
    )
  }
  return (
    <div className="acct-conflict" role="group" aria-label="Progress from a different account">
      <p tabIndex={-1} ref={headRef}><strong>This device already has progress from a different account.</strong></p>
      <p>Choose what happens to it. Nothing is changed until you choose.</p>
      <div className="buttons">
        <button type="button" className="primary" disabled={pending} onClick={() => decide('merge-into-this-account')}>
          {pending ? 'Working...' : "Combine this device's progress into this account"}
        </button>
        <button type="button" className="secondary" disabled={pending} onClick={() => syncBoot.askFresh()}>Start fresh on this device</button>
        <button type="button" className="secondary" disabled={pending} onClick={() => { void syncBoot.cancel() }}>Cancel</button>
      </div>
      <p className="note small">Cancel signs you out again. Your progress on this device stays as it is.</p>
    </div>
  )
}

function SyncChip() {
  const sync = useSyncStatus()
  const pwa = usePwaStatus()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  const text = sync.state === 'off' ? 'Starting sync...' : describeStatus(sync, now)
  return (
    <>
      <div className="acct-syncrow">
        <p className="acct-chip" data-state={sync.state} role="status">
          <span aria-hidden="true">{sync.state === 'idle' ? '*' : '-'}</span> {text}
        </p>
        <button type="button" className="secondary" disabled={sync.state === 'syncing' || sync.state === 'off'} onClick={() => { void syncNow() }}>
          Sync now
        </button>
        {sync.state === 'update-needed' && pwa.kind === 'update-ready' && (
          <button type="button" className="primary" onClick={() => { void checkForUpdates() }}>Check for updates</button>
        )}
      </div>
      {sync.summary && <SyncNote text={sync.summary} />}
      {sync.epochChanged && <SyncNote text="Your synced data was reset elsewhere; this device kept its progress and re-uploaded it." />}
    </>
  )
}

/** One-time note from the engine; Dismiss tells the engine to forget it. */
function SyncNote({ text }: { text: string }) {
  return (
    <div className="acct-banner" role="status">
      <p>{text}</p>
      <div className="buttons"><button type="button" className="secondary" onClick={acknowledgeSyncNotice}>Dismiss</button></div>
    </div>
  )
}

function SignedIn({ auth, say }: { auth: AuthState; say: (s: string) => void }) {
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
      <SyncChip />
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
        <a className="secondary acct-export" href="/api/account/export" download aria-describedby="acct-export-note">Export my data</a>
      </div>
      <p id="acct-export-note" className="note small">Export my data saves a backup file of what your account holds. Restoring a file later adds it to your account; nothing is deleted.</p>

      {auth.role === 'super' && <AdminsSection say={say} />}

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
