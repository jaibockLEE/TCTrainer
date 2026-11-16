import { useEffect, useReducer, useRef, useState } from 'react'
import {
  confirmDelete, describeStatus, dismissExpired, requestCode, revokeDevice, signOut, signOutAll, startDelete, useAuth, useSyncStatus, verifyCode,
  type AuthState,
} from '../lib/auth'
import { tr } from '../lib/i18n'
import { SYSTEM } from '../lib/l10n/system'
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
      <h3 id="account-h" tabIndex={-1} ref={headingRef}>{signedIn ? tr('Your account', '你的帳號') : tr('Sign in', '登入')}</h3>
      <p className="note acct-notice" role="status" aria-live="polite">{notice}</p>
      {auth.status === 'loading' && <p className="note">{tr('Checking your account...', '正在確認你的帳號…')}</p>}
      {expired && !wantSignIn && (
        <div className="acct-banner" role="status">
          <p>{tr(<><strong>Sign in again to keep syncing.</strong> Your progress on this device is safe and unchanged.</>, <><strong>請重新登入以繼續同步。</strong>這台裝置上的進度很安全，沒有改變。</>)}</p>
          <div className="buttons">
            <button type="button" className="primary" onClick={() => setWantSignIn(true)}>{tr('Sign in again', '重新登入')}</button>
            <button type="button" className="secondary" onClick={dismissExpired}>{SYSTEM.notNow}</button>
          </div>
        </div>
      )}
      {(auth.status === 'signed-out' || (expired && wantSignIn)) && (
        <SignIn onDone={() => { setSignedInTick((n) => n + 1); setWantSignIn(false); setNotice(tr('You are signed in.', '你已經登入了。')) }} />
      )}
      {signedIn && (phase.step === 'idle' ? <SignedIn auth={auth} say={setNotice} /> : <SyncConflict phase={phase} />)}
      <details className="acct-store">
        <summary>{tr('What we store', '我們儲存的資料')}</summary>
        <ul>
          <li>{tr('Your email address, to sign you in.', '你的電子郵件地址，用來讓你登入。')}</li>
          <li>{tr('The progress and settings you sync.', '你同步的進度和設定。')}</li>
          <li>{tr('Your leaderboard nickname and weekly score, only if you join a leaderboard.', '你的排行榜暱稱和每週分數，只有在你加入排行榜時才會儲存。')}</li>
        </ul>
        <p className="note small">{tr('We never store your name or birth date. You can delete everything here at any time.', '我們絕不儲存你的姓名或生日。你隨時可以在這裡刪除所有資料。')}</p>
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
    if (await send()) setInfo(tr('A new code is on its way.', '新的驗證碼已經寄出。'))
  }
  const different = () => { dispatch({ type: 'changeEmail' }); setCode(''); setAgreed(false); setAgeError(false); setInfo(''); setEmailError(false) }

  if (done) return <p className="note" role="status">{tr('Signed in.', '已登入。')}</p>

  if (flow.step === 'code') {
    return (
      <form className="acct-form" onSubmit={(e) => { e.preventDefault(); if (codeComplete(code) && !pending) { lastTried.current = code; void verify(code) } }}>
        <p>{tr(<>We sent a {CODE_LENGTH}-digit code to <strong>{flow.email}</strong>. It works for 10 minutes.</>, <>我們已把 {CODE_LENGTH} 位數的驗證碼寄到 <strong>{flow.email}</strong>，10 分鐘內有效。</>)}</p>
        <label className="acct-field">
          <span>{SYSTEM.codeFromEmail}</span>
          <input
            ref={codeRef} className="acct-code" value={code} onChange={(e) => setCode(cleanCode(e.target.value))}
            autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]*" maxLength={CODE_LENGTH}
            aria-describedby="acct-code-help" readOnly={pending}
          />
        </label>
        <p id="acct-code-help" className="note small">{COPY.noEmail} {tr(`We sign you in as soon as all ${CODE_LENGTH} digits are in.`, `輸入完 ${CODE_LENGTH} 位數字，就會馬上幫你登入。`)}</p>
        {flow.needAge && (
          <>
            <p className="note" role="status">{COPY.ageNeeded}</p>
            <label className="acct-check">
              <input type="checkbox" checked={flow.confirm13} disabled={pending} onChange={(e) => tickAge(e.target.checked)} />
              <span>{SYSTEM.thirteen}</span>
            </label>
          </>
        )}
        <Problem>{errorCopy(flow.error, flow.issue)}</Problem>
        {info && <p className="note" role="status">{info}</p>}
        <div className="buttons">
          <button type="submit" className="primary" disabled={!codeComplete(code) || pending || flow.needAge}>{pending ? tr('Checking...', '確認中…') : tr('Sign in', '登入')}</button>
          <button type="button" className="secondary" disabled={wait > 0 || pending} onClick={resend}>
            {wait > 0 ? tr(`Send a new code in ${wait}s`, `${wait} 秒後可重新傳送`) : tr('Send a new code', '重新傳送驗證碼')}
          </button>
          <button type="button" className="secondary" onClick={different}>{tr('Use a different email', '改用其他電子郵件')}</button>
        </div>
        <p className="visually-hidden" aria-live="polite">{wait === 0 && flow.resendAt !== null ? tr('You can ask for a new code now.', '現在可以重新索取驗證碼了。') : ''}</p>
      </form>
    )
  }

  return (
    <form className="acct-form" onSubmit={submitEmail} noValidate>
      <p>{tr("Optional. Sign in with your email to keep your progress safe and use it on other devices. Nothing changes if you don't.", '可以不用登入。用電子郵件登入，就能安全保存進度，也能在其他裝置上使用。不登入也完全不影響。')}</p>
      <label className="acct-field">
        <span>{tr('Email address', '電子郵件地址')}</span>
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
        <span>{SYSTEM.thirteen}</span>
      </label>
      {ageError && <p id="acct-age-err" className="acct-error" role="alert"><span aria-hidden="true">! </span>{COPY.age}</p>}
      <Problem>{errorCopy(flow.error)}</Problem>
      <div className="buttons">
        <button type="submit" className="primary" disabled={pending}>{pending ? SYSTEM.sending : tr('Send code', '傳送驗證碼')}</button>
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
  const working = tr('Working...', '處理中…')
  if (phase.step === 'confirm-fresh') {
    return (
      <div className="acct-conflict" role="group" aria-label={tr('Start fresh on this device', '在這台裝置上重新開始')}>
        <p tabIndex={-1} ref={headRef}><strong>{tr('Erase the study progress on this device?', '要清除這台裝置上的學習進度嗎？')}</strong></p>
        <p>{tr(<>The study progress stored on <strong>this device</strong> will be erased. Your settings are kept, and the other account's data in the cloud is not touched.</>, <>存在<strong>這台裝置</strong>上的學習進度會被清除。你的設定會保留，另一個帳號在雲端的資料也不會受影響。</>)}</p>
        <div className="buttons">
          <button type="button" className="danger" disabled={pending} onClick={() => decide('start-fresh-on-this-device')}>
            {pending ? working : tr('Erase progress on this device', '清除這台裝置上的進度')}
          </button>
          <button type="button" className="secondary" disabled={pending} onClick={() => syncBoot.back()}>{tr('Go back', '返回')}</button>
        </div>
      </div>
    )
  }
  return (
    <div className="acct-conflict" role="group" aria-label={tr('Progress from a different account', '來自另一個帳號的進度')}>
      <p tabIndex={-1} ref={headRef}><strong>{tr('This device already has progress from a different account.', '這台裝置上已經有另一個帳號的進度。')}</strong></p>
      <p>{tr('Choose what happens to it. Nothing is changed until you choose.', '請選擇要怎麼處理。在你選擇之前，什麼都不會改變。')}</p>
      <div className="buttons">
        <button type="button" className="primary" disabled={pending} onClick={() => decide('merge-into-this-account')}>
          {pending ? working : tr("Combine this device's progress into this account", '把這台裝置的進度合併到這個帳號')}
        </button>
        <button type="button" className="secondary" disabled={pending} onClick={() => syncBoot.askFresh()}>{tr('Start fresh on this device', '在這台裝置上重新開始')}</button>
        <button type="button" className="secondary" disabled={pending} onClick={() => { void syncBoot.cancel() }}>{SYSTEM.cancel}</button>
      </div>
      <p className="note small">{tr('Cancel signs you out again. Your progress on this device stays as it is.', '選擇取消會讓你再次登出。這台裝置上的進度會維持原樣。')}</p>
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
  const text = sync.state === 'off' ? tr('Starting sync...', '正在開始同步…') : describeStatus(sync, now)
  return (
    <>
      <div className="acct-syncrow">
        <p className="acct-chip" data-state={sync.state} role="status">
          <span aria-hidden="true">{sync.state === 'idle' ? '*' : '-'}</span> {text}
        </p>
        <button type="button" className="secondary" disabled={sync.state === 'syncing' || sync.state === 'off'} onClick={() => { void syncNow() }}>
          {tr('Sync now', '立即同步')}
        </button>
        {sync.state === 'update-needed' && pwa.kind === 'update-ready' && (
          <button type="button" className="primary" onClick={() => { void checkForUpdates() }}>{SYSTEM.checkForUpdates}</button>
        )}
      </div>
      {sync.summary && <SyncNote text={sync.summary} />}
      {sync.epochChanged && <SyncNote text={tr('Your synced data was reset elsewhere; this device kept its progress and re-uploaded it.', '你同步的資料在別的地方被重設了；這台裝置保留了自己的進度，並重新上傳。')} />}
    </>
  )
}

/** One-time note from the engine; Dismiss tells the engine to forget it. */
function SyncNote({ text }: { text: string }) {
  return (
    <div className="acct-banner" role="status">
      <p>{text}</p>
      <div className="buttons"><button type="button" className="secondary" onClick={acknowledgeSyncNotice}>{SYSTEM.dismiss}</button></div>
    </div>
  )
}

function SignedIn({ auth, say }: { auth: AuthState; say: (s: string) => void }) {
  const [now] = useState(() => Date.now())
  const out = async (all: boolean) => {
    const res = await (all ? signOutAll() : signOut())
    if (res.ok || res.kind === 'unauthorised') say(tr(`You are signed out${all ? ' of all devices' : ''}. Your study data on this device is unchanged.`, `你已經${all ? '從所有裝置' : ''}登出。這台裝置上的學習資料沒有改變。`))
  }
  const remove = async (id: string, label: string) => {
    const res = await revokeDevice(id)
    if (res.ok) say(tr(`${label || 'That device'} was signed out.`, `${label || '那台裝置'}已經登出。`))
  }
  const signOutThis = tr('Sign out this device', '登出這台裝置')
  return (
    <div className="acct-signed">
      <p>{tr(<>Signed in as <strong>{auth.email}</strong></>, <>已登入：<strong>{auth.email}</strong></>)}</p>
      <SyncChip />
      <Problem>{auth.error ? errorCopy(auth.error) : ''}</Problem>

      <h4>{tr('Your devices', '你的裝置')}</h4>
      {auth.devices?.length ? (
        <ul className="acct-devices">
          {auth.devices.map((d) => (
            <li key={d.id}>
              <div>
                <strong>{d.label || tr('Unknown device', '不明裝置')}</strong>{d.current && <>{' '}<span className="acct-badge">{tr('This device', '這台裝置')}</span></>}
                <div className="note small">{tr(`Last used ${lastUsedText(d.lastUsed, now)}`, `上次使用：${lastUsedText(d.lastUsed, now)}`)}</div>
              </div>
              <button type="button" className="secondary" disabled={auth.busy} onClick={() => remove(d.id, d.label)}
                aria-label={d.current ? signOutThis : tr(`Remove ${d.label || 'unknown device'}`, `移除${d.label || '不明裝置'}`)}>
                {d.current ? signOutThis : tr('Remove', '移除')}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="note">{auth.devices ? tr('No devices to show.', '沒有裝置可以顯示。') : tr('Loading devices...', '正在載入裝置…')}</p>}

      <div className="buttons">
        <button type="button" className="secondary" disabled={auth.busy} onClick={() => out(false)}>{tr('Sign out', '登出')}</button>
        <button type="button" className="secondary" disabled={auth.busy} onClick={() => out(true)}>{tr('Sign out of all devices', '從所有裝置登出')}</button>
        <a className="secondary acct-export" href="/api/account/export" download aria-describedby="acct-export-note">{SYSTEM.exportMyData}</a>
      </div>
      <p id="acct-export-note" className="note small">{tr('Export my data saves a backup file of what your account holds. Restoring a file later adds it to your account; nothing is deleted.', '「匯出我的資料」會把帳號裡的資料存成一個備份檔。之後還原這個檔案時，資料會加進你的帳號，不會刪除任何東西。')}</p>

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
    if (res.ok) { dispatch({ type: 'codeSent' }); say(tr('We emailed you a code to confirm.', '我們已寄給你一個確認用的驗證碼。')) } else dispatch({ type: 'failed', kind: res.kind })
  }
  const confirm = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!codeComplete(code) || pending) return
    setPending(true)
    const res = await confirmDelete(code)
    setPending(false)
    if (res.ok) { say(tr('Your account was deleted. Your study data on this device is unchanged.', '你的帳號已經刪除。這台裝置上的學習資料沒有改變。')); return }
    dispatch({ type: 'failed', kind: res.kind })
    setCode('')
    codeRef.current?.focus()
  }
  const cancel = () => { dispatch({ type: 'cancel' }); setCode(''); setTimeout(() => btnRef.current?.focus(), 0) }

  if (d.step === 'idle') {
    return <div className="buttons acct-delete"><button ref={btnRef} type="button" className="danger" onClick={() => dispatch({ type: 'open' })}>{SYSTEM.deleteAccount}</button></div>
  }
  return (
    <div className="acct-delete" role="group" aria-label={SYSTEM.deleteAccount}>
      <p><strong>{SYSTEM.deleteAccount}</strong></p>
      <p>{tr("This permanently deletes your email address, your synced progress and settings, and your leaderboard nickname and scores from our server. It can't be undone.", '這會從我們的伺服器永久刪除你的電子郵件地址、同步的進度和設定，以及排行榜暱稱和分數。刪除後無法復原。')}</p>
      <p>{tr('The study data stored on your devices stays where it is. You can keep studying, signed out.', '存在你裝置上的學習資料會留著。你可以在登出的狀態下繼續學習。')}</p>
      {d.step === 'explain' ? (
        <>
          <Problem>{errorCopy(d.error)}</Problem>
          <div className="buttons">
            <button type="button" className="danger" disabled={pending} onClick={sendCode}>{pending ? SYSTEM.sending : tr('Send me a code', '寄驗證碼給我')}</button>
            <button type="button" className="secondary" onClick={cancel}>{SYSTEM.keepAccount}</button>
          </div>
        </>
      ) : (
        <form onSubmit={confirm} className="acct-form">
          <label className="acct-field">
            <span>{SYSTEM.codeFromEmail}</span>
            <input
              ref={codeRef} className="acct-code" value={code} onChange={(e) => setCode(cleanCode(e.target.value))}
              autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]*" maxLength={CODE_LENGTH} readOnly={pending}
            />
          </label>
          <Problem>{errorCopy(d.error)}</Problem>
          <div className="buttons">
            <button type="submit" className="danger" disabled={!codeComplete(code) || pending}>{pending ? tr('Deleting...', '刪除中…') : tr('Delete my account for good', '永久刪除我的帳號')}</button>
            <button type="button" className="secondary" onClick={cancel}>{SYSTEM.keepAccount}</button>
          </div>
        </form>
      )}
    </div>
  )
}
