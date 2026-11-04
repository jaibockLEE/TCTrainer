import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { BackupError, readBackupFile, restoreBackup, type Backup, type BackupSummary } from '../lib/backup'
import { introStepCount } from '../lib/intro'
import { TEACHER_ACCESS } from '../lib/labels'
import type { LandingChoice } from '../lib/landing'
import { SignIn } from './AccountPanel'
import './account.css'
import './landing.css'
import './onboarding.css'

// The first-launch intro: three plain steps (what it is, how a lesson works, an optional account), a choice screen,
// the short invite screen, and "Welcome back" for people arriving on a new address. LandingGate (Landing.tsx) decides
// WHEN to show it and what to remember; this file is only the screens. Sign-in is the existing SignIn form.

type Screen =
  | { k: 'step'; n: number }
  | { k: 'choice' }
  | { k: 'signin'; back: Screen }
  | { k: 'welcome' }
  | { k: 'invite' }

export interface OnboardingProps {
  /** first: the real thing (ends in a choice). replay: from Help, steps only, remembers nothing. */
  mode: 'first' | 'replay'
  /** The server has accounts on (step 3 and sign-in exist). */
  accounts: boolean
  /** The browser reports a connection; signing in needs one. */
  online: boolean
  /** A group invite is waiting: start on the short invite screen. */
  invited?: boolean
  /** The learner chose: 'skipped' = continue without an account, 'signed-in' = signed in on a screen here. */
  onChoose?: (c: LandingChoice, then?: 'help' | 'teachers') => void
  /** A backup was restored (the app reloads afterwards). */
  onRestored?: () => void
  /** Replay only: leave the intro. */
  onExit?: () => void
}

/** Moves focus to its heading when a screen appears, so a screen reader announces the new screen. */
function Heading({ id, children, describedBy, compact }: { id: string; children: ReactNode; describedBy?: string; compact?: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  return <h1 id={id} className={compact ? 'ob-h compact' : 'ob-h'} tabIndex={-1} ref={ref} aria-describedby={describedBy}>{children}</h1>
}

function Brand() { return <span className="ob-brand"><span className="brand-mark">TC</span> Trainer</span> }

function Dots({ n, total }: { n: number; total: number }) {
  // Decoration only: the visible "Step n of m" text carries the information.
  return <div className="ob-dots" aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} className={i === n - 1 ? 'on' : ''} />)}</div>
}

export function Onboarding({ mode, accounts, online, invited = false, onChoose, onRestored, onExit }: OnboardingProps) {
  const [screen, setScreen] = useState<Screen>(() => (invited && mode === 'first' ? { k: 'invite' } : { k: 'step', n: 1 }))
  // Set when the steps were opened from the invite screen: they end back there, not at the choice screen.
  const [fromInvite, setFromInvite] = useState(false)
  const replay = mode === 'replay'
  const canSignIn = accounts && online
  const total = introStepCount(accounts)

  const choose = (c: LandingChoice, then?: 'help' | 'teachers') => onChoose?.(c, then)
  const toChoice = () => setScreen({ k: 'choice' })
  const afterSteps = () => {
    if (replay) onExit?.()
    else if (fromInvite) { setFromInvite(false); setScreen({ k: 'invite' }) }
    else toChoice()
  }
  const goStep = (n: number) => setScreen({ k: 'step', n })

  const onKeyDown = (e: KeyboardEvent) => { if (replay && e.key === 'Escape') { e.stopPropagation(); onExit?.() } }
  const shell = (labelId: string, body: ReactNode, data: string) => replay ? (
    <div className="ob-overlay" key={data} onKeyDown={onKeyDown}>
      <div className="landing ob" role="dialog" aria-modal="true" aria-labelledby={labelId} data-screen={data}>{body}</div>
    </div>
  ) : (
    <main className="landing ob" key={data} aria-labelledby={labelId} data-screen={data}>{body}</main>
  )

  // ---- steps ------------------------------------------------------------------------------------------------
  if (screen.k === 'step') {
    const n = Math.min(screen.n, total)
    const last = n === total
    const showBack = n > 1 || fromInvite
    const nextLabel = last ? (replay ? 'Done' : fromInvite ? 'Back to sign in' : 'Next') : 'Next'
    const back = () => { if (n > 1) goStep(n - 1); else { setFromInvite(false); setScreen({ k: 'invite' }) } }
    return shell('ob-h', (
      <>
        <div className="ob-top">
          <Brand />
          <button type="button" className="ob-link" onClick={afterSteps}>Skip</button>
        </div>
        <p className="ob-stepno" id="ob-step">Step {n} of {total}</p>
        {n === 1 && (
          <>
            <div className="ob-hero" aria-hidden="true">
              <div className="ob-card">
                <div className="ob-hanzi" lang="zh-TW">你好</div>
                <div className="ob-py">nǐ hǎo</div>
                <div>Hello</div>
              </div>
            </div>
            <Heading id="ob-h" describedBy="ob-step">Learn Traditional Chinese, a little each day</Heading>
            <p className="ob-lead">Short lessons that teach you to understand, read, write and say real words.</p>
            <p className="ob-lead">It is free. Once you save a book, it works without internet.</p>
          </>
        )}
        {n === 2 && (
          <>
            <Heading id="ob-h" describedBy="ob-step">How a lesson works</Heading>
            <p className="ob-lead">Each lesson takes about 10 minutes. You do four things:</p>
            <ul className="ob-rows">
              <li><span className="ob-glyph" lang="zh-TW" aria-hidden="true">聽</span><span><b>Listen</b><small>Hear a word or a sentence.</small></span></li>
              <li><span className="ob-glyph" lang="zh-TW" aria-hidden="true">點</span><span><b>Tap</b><small>Tap the right answer.</small></span></li>
              <li><span className="ob-glyph" lang="zh-TW" aria-hidden="true">寫</span><span><b>Write</b><small>Type or build the word.</small></span></li>
              <li><span className="ob-glyph" lang="zh-TW" aria-hidden="true">說</span><span><b>Speak</b><small>Say it out loud (optional).</small></span></li>
            </ul>
            <p className="ob-small">Wrong answer? No problem. Missed words come back later.</p>
          </>
        )}
        {n === 3 && (
          <>
            <Heading id="ob-h" describedBy="ob-step">An account is optional</Heading>
            <p className="ob-lead">You can use everything without one. A free account lets you:</p>
            <ul className="ob-rows">
              <li><span className="ob-glyph" aria-hidden="true">&#8644;</span><span><b>Keep your progress</b><small>On your phone, tablet and computer.</small></span></li>
              <li><span className="ob-glyph" aria-hidden="true">&#9786;</span><span><b>Join a class group</b><small>If your teacher gave you a code or link.</small></span></li>
            </ul>
            <p className="ob-small">We only use your email to send you a sign-in code.</p>
          </>
        )}
        <div className="ob-grow" />
        <Dots n={n} total={total} />
        <div className={showBack ? 'ob-btns two' : 'ob-btns'}>
          {showBack && <button type="button" className="secondary" onClick={back}>Back</button>}
          <button type="button" className="primary" onClick={() => (last ? afterSteps() : goStep(n + 1))}>{nextLabel}</button>
        </div>
        {n === 1 && !replay && !fromInvite && (
          <p className="ob-center">Already use TC Trainer? <button type="button" className="ob-link" onClick={() => setScreen({ k: 'welcome' })}>{canSignIn ? 'Restore or sign in' : 'Restore a backup'}</button></p>
        )}
      </>
    ), `step-${n}`)
  }

  // ---- choice -----------------------------------------------------------------------------------------------
  if (screen.k === 'choice') {
    return shell('ob-h', (
      <>
        <div className="ob-top"><Brand /></div>
        <Heading id="ob-h">How do you want to start?</Heading>
        <p className="ob-lead">
          {canSignIn ? 'You can add an account later in Settings, under Account.'
            : accounts ? 'You seem to be offline, so signing in is not available right now. You can add an account later in Settings, under Account.'
            : 'TC Trainer works fully on this device. Your progress is saved here.'}
        </p>
        <div className="ob-grow" />
        <div className="ob-btns">
          <button type="button" className="primary ob-big" onClick={() => choose('skipped')}>{canSignIn ? 'Continue without an account' : 'Start'}</button>
          {canSignIn && <button type="button" className="secondary ob-big" onClick={() => setScreen({ k: 'signin', back: screen })}>Sign in with email</button>}
          <button type="button" className="ob-link landing-help" onClick={() => choose('skipped', 'help')}>Help and guides</button>
          {accounts && <button type="button" className="ob-link landing-help landing-teachers" onClick={() => choose('skipped', 'teachers')}>{TEACHER_ACCESS.introLink}</button>}
        </div>
        {canSignIn && <p className="ob-center">Accounts are for ages 13 and up.</p>}
      </>
    ), 'choice')
  }

  // ---- sign in (the existing form on its own screen) -----------------------------------------------------------
  if (screen.k === 'signin') {
    const to = screen.back
    return shell('ob-h', (
      <>
        <div className="ob-top"><button type="button" className="ob-back" onClick={() => setScreen(to)}><span aria-hidden="true">&lsaquo;</span> Back</button></div>
        <Heading id="ob-h">Sign in with email</Heading>
        <p className="ob-small">We only use your email to send you a sign-in code. Accounts are for ages 13 and up; we will ask you to confirm that when you sign in.</p>
        <div className="account landing-signin"><SignIn onDone={() => choose('signed-in')} /></div>
      </>
    ), 'signin')
  }

  // ---- welcome back -----------------------------------------------------------------------------------------------
  if (screen.k === 'welcome') {
    return shell('ob-h', <WelcomeBack canSignIn={canSignIn} onBack={() => goStep(1)} onSignIn={() => setScreen({ k: 'signin', back: screen })} onFresh={toChoice} onRestored={() => onRestored?.()} />, 'welcome-back')
  }

  // ---- invite arrival -----------------------------------------------------------------------------------------------
  return shell('ob-h', (
    <>
      <div className="ob-top"><Brand /></div>
      <Heading id="ob-h">Welcome to TC Trainer</Heading>
      {/* Deliberately generic: the group's name is not revealed before the learner has signed in. */}
      <div className="landing-invite" role="status">
        <p><strong>You've been invited to join a group.</strong></p>
        <p>Sign in or make a free account below, then you can join with one tap.</p>
      </div>
      <div className="account landing-signin"><SignIn onDone={() => choose('signed-in')} /></div>
      <div className="ob-btns ob-skipnow">
        <button type="button" className="secondary" onClick={() => choose('skipped')}>Not now, continue without an account</button>
      </div>
      <p className="ob-center">New here? <button type="button" className="ob-link" onClick={() => { setFromInvite(true); goStep(1) }}>See how TC Trainer works (1 minute)</button></p>
      <p className="ob-center">Your invite link stays saved for a week.</p>
    </>
  ), 'invite')
}

type Picked = { backup: Backup; summary: BackupSummary } | { error: string } | null

function WelcomeBack({ canSignIn, onBack, onSignIn, onFresh, onRestored }: {
  canSignIn: boolean; onBack: () => void; onSignIn: () => void; onFresh: () => void; onRestored: () => void
}) {
  const [picked, setPicked] = useState<Picked>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const confirmHead = useRef<HTMLHeadingElement>(null)
  const ready = !!picked && 'backup' in picked
  useEffect(() => { if (ready) confirmHead.current?.focus({ preventScroll: true }) }, [ready])

  const choose = async (file: File | undefined) => {
    if (!file) return
    try { setPicked(await readBackupFile(file)) } catch (e) { setPicked({ error: e instanceof BackupError ? e.message : "Couldn't read that file." }) }
  }
  const restore = async () => {
    if (!picked || 'error' in picked || busy) return
    setBusy(true)
    try { await restoreBackup(picked.backup); onRestored() } catch { setBusy(false); setPicked({ error: "Couldn't restore that file. Nothing was changed." }) }
  }
  const pick = <input ref={input} type="file" accept=".json,application/json" hidden onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = '' }} />

  return (
    <>
      <div className="ob-top"><button type="button" className="ob-back" onClick={onBack}><span aria-hidden="true">&lsaquo;</span> Back</button></div>
      <Heading id="ob-h">Welcome back</Heading>
      <p className="ob-lead">Bring your progress with you. Pick the one that fits.</p>
      <ul className="ob-rows">
        {canSignIn && <li><span className="ob-glyph" aria-hidden="true">&#9993;</span><span><b>Sign in with email</b><small>Your progress comes back from your account.</small></span></li>}
        <li><span className="ob-glyph" aria-hidden="true">&#128190;</span><span><b>Restore a backup file</b><small>The file you saved with Download a backup.</small></span></li>
      </ul>
      {picked && 'error' in picked && <p className="note error-text" role="alert">{picked.error}</p>}
      {picked && 'backup' in picked && (
        <div className="ob-confirm" role="group" aria-labelledby="ob-restore-h">
          <h2 id="ob-restore-h" tabIndex={-1} ref={confirmHead}>Restore this backup?</h2>
          <p>
            {picked.summary.exportedAt ? <>Saved {picked.summary.exportedAt.toLocaleDateString()}. </> : null}
            {picked.summary.cards.toLocaleString()} cards, {picked.summary.answers.toLocaleString()} answers
            {picked.summary.lessons > 0 ? <>, {picked.summary.lessons.toLocaleString()} lesson{picked.summary.lessons === 1 ? '' : 's'} completed</> : null}.
          </p>
          <div className="ob-btns">
            <button type="button" className="primary" disabled={busy} onClick={restore}>{busy ? 'Restoring…' : 'Restore this backup'}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => { setPicked(null); input.current?.click() }}>Choose another file</button>
          </div>
        </div>
      )}
      <div className="ob-grow" />
      {!ready && (
        <div className="ob-btns">
          {canSignIn && <button type="button" className="primary" onClick={onSignIn}>Sign in with email</button>}
          <button type="button" className={canSignIn ? 'secondary' : 'primary'} onClick={() => input.current?.click()}>Restore a backup file</button>
          <button type="button" className="ob-link" onClick={onFresh}>Never mind, start fresh</button>
        </div>
      )}
      {pick}
    </>
  )
}
