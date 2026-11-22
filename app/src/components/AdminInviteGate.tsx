import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { clearPendingAdminInvite, redeemAdminInvite, usePendingAdminInvite, type InviteFailure } from '../lib/adminInvite'
import { refresh as refreshAuth, useAuth } from '../lib/auth'
import { ADMIN_INVITES as T } from '../lib/l10n/adminInvites'
import { refreshBoard } from '../lib/leaderboard'
import './adminInvite.css'
import './leaderboard.css'

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
/** Another modal (an update, the first-launch screen, onboarding) is showing: wait for it. */
const otherModal = () => document.querySelector('[aria-modal="true"]:not(.ai-card), .update-backdrop, .landing') !== null

type Phase = { kind: 'ask' } | { kind: 'busy' } | { kind: 'done' } | { kind: 'already' } | { kind: 'error'; text: string; final: boolean }

/** Failures that mean this link cannot work for this person (forgotten); a network, server or rate problem keeps it to try again. */
const errorFor = (k: InviteFailure): { text: string; final: boolean } =>
  k === 'bad_invite' ? { text: T.badText, final: true }
    : k === 'rate' ? { text: T.rateText, final: false }
    : k === 'full' ? { text: T.fullText, final: true }
    : k === 'network' ? { text: T.failNetwork, final: false }
    : k === 'unavailable' ? { text: T.failOff, final: false }
    : k === 'unauthorised' ? { text: T.failSession, final: false }
    : { text: T.failOther, final: false }

/**
 * Someone opened a one-time admin invite link (#admin-invite=..., read in main.tsx). Signed out: a calm card asking them to
 * sign in first (the token waits in sessionStorage). Signed in: a dialog "Become an admin?"; Accept redeems the invite and,
 * on success, the Admin tools appear on the Friends tab.
 */
export function AdminInviteGate({ onSignIn, onOpenFriends }: { onSignIn: () => void; onOpenFriends: () => void }) {
  const token = usePendingAdminInvite()
  const auth = useAuth()
  // Once open, the dialog stays until it is closed, even after the token has been used and forgotten (it shows the result).
  const [open, setOpen] = useState(false)
  const signedIn = auth.status === 'signed-in'

  // Opens when signed in with a token, but never over another modal: look again every second while one is up.
  useEffect(() => {
    if (!token || !signedIn || open) return
    let timer = 0
    const look = () => { if (otherModal()) timer = window.setTimeout(look, 1000); else setOpen(true) }
    look()
    return () => clearTimeout(timer)
  }, [token, signedIn, open])

  if (open) return createPortal(<InviteDialog token={token} onClose={() => setOpen(false)} onOpenFriends={onOpenFriends} />, document.body)
  if (!token || auth.status === 'loading') return null
  if (!auth.config.accounts) {
    return (
      <div className="lb-card ai-note" role="status">
        <p>{T.noAccounts}</p>
        <div className="buttons"><button type="button" className="secondary" onClick={clearPendingAdminInvite}>{T.dismiss}</button></div>
      </div>
    )
  }
  if (signedIn) return null
  return (
    <div className="lb-card ai-note" role="group" aria-labelledby="ai-signin-h">
      <p id="ai-signin-h"><strong>{T.signInTitle}</strong></p>
      <p>{T.signInText}</p>
      <div className="buttons">
        <button type="button" className="primary" onClick={onSignIn}>{T.signIn}</button>
        <button type="button" className="secondary" onClick={clearPendingAdminInvite}>{T.notNow}</button>
      </div>
    </div>
  )
}

function InviteDialog({ token, onClose, onOpenFriends }: { token: string | null; onClose: () => void; onOpenFriends: () => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: 'ask' })
  const box = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLHeadingElement>(null)

  // Focus starts on the heading (so the explanation is read first), stays inside, and goes back where it was afterwards.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    head.current?.focus({ preventScroll: true })
    const back = (e: FocusEvent) => { if (box.current && !box.current.contains(e.target as Node)) head.current?.focus({ preventScroll: true }) }
    document.addEventListener('focusin', back)
    return () => {
      document.removeEventListener('focusin', back)
      if (before?.isConnected && before !== document.body) before.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => { if (phase.kind !== 'ask' && phase.kind !== 'busy') head.current?.focus({ preventScroll: true }) }, [phase.kind])

  // Closing always forgets the token ("Not now", or after any result); the link can be opened again while it is valid.
  const close = () => {
    if (phase.kind === 'busy') return
    clearPendingAdminInvite()
    onClose()
  }

  const accept = async () => {
    if (!token || phase.kind === 'busy') return
    setPhase({ kind: 'busy' })
    const res = await redeemAdminInvite(token)
    let next: Phase
    if (res.ok) {
      next = { kind: res.data.status === 'already' ? 'already' : 'done' }
      void refreshAuth()
      void refreshBoard({ force: true })
    } else next = { kind: 'error', ...errorFor(res.kind) }
    // A final answer forgets the token; the dialog stays open with the result until it is closed.
    if (next.kind !== 'error' || next.final) clearPendingAdminInvite()
    setPhase(next)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
    if (e.key !== 'Tab') return
    const items = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => !el.hasAttribute('disabled'))
    if (items.length === 0) { e.preventDefault(); return }
    const first = items[0]!
    const last = items[items.length - 1]!
    const at = document.activeElement
    if (e.shiftKey && (at === first || at === head.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
  }

  const title = phase.kind === 'done' ? T.doneTitle : phase.kind === 'already' ? T.alreadyTitle : phase.kind === 'error' && phase.final ? T.badTitle : T.askTitle
  const text = phase.kind === 'done' ? T.doneText : phase.kind === 'already' ? T.alreadyText : phase.kind === 'error' && phase.final ? phase.text : T.askText
  const asking = phase.kind === 'ask' || phase.kind === 'busy' || (phase.kind === 'error' && !phase.final)
  return (
    <div className="ai-backdrop" data-testid="admin-invite-dialog" data-phase={phase.kind}>
      <div className="ai-card" role="dialog" aria-modal="true" aria-labelledby="ai-title" aria-describedby="ai-text" ref={box} onKeyDown={onKeyDown}>
        <h2 id="ai-title" tabIndex={-1} ref={head}>{title}</h2>
        <p id="ai-text">{text}</p>
        {phase.kind === 'error' && !phase.final && <p className="lb-error" role="alert"><span aria-hidden="true">! </span>{phase.text}</p>}
        <div className="ai-actions">
          {asking && (
            <>
              <button type="button" className="primary wide" disabled={phase.kind === 'busy'} onClick={accept}>{phase.kind === 'busy' ? T.accepting : T.accept}</button>
              <button type="button" className="secondary wide" disabled={phase.kind === 'busy'} onClick={close}>{T.notNow}</button>
            </>
          )}
          {phase.kind === 'done' && <button type="button" className="primary wide" onClick={() => { close(); onOpenFriends() }}>{T.openFriends}</button>}
          {!asking && <button type="button" className={phase.kind === 'done' ? 'secondary wide' : 'primary wide'} onClick={close}>{T.close}</button>}
        </div>
      </div>
    </div>
  )
}
