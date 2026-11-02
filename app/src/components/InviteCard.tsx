import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { clearPendingInvite, usePendingInvite } from '../lib/invite'
import { joinWithCode, type BoardFailure, type BoardState } from '../lib/leaderboard'
import { failureCopy, showCode } from './leaderboardModel'
import './leaderboard.css'

/** Failures that mean this link cannot work, so it is forgotten (a network or rate problem keeps it for another try). */
const FINAL: BoardFailure[] = ['bad_code', 'full', 'limit', 'off', 'forbidden', 'bad_request']

const closedCopy = (kind: BoardFailure): string =>
  kind === 'bad_code' ? 'This invite link is no longer valid. It may have been replaced. Ask for a new link.'
    : kind === 'off' ? "Friends groups aren't switched on right now, so the invite could not be used."
    : failureCopy(kind)

/**
 * "Join this group": shown on the Friends tab for a signed-in learner with a pending invite link. The group's name is
 * not shown until the server has accepted the code. Joining keeps the learner hidden until they choose to appear.
 */
export function InviteCard({ s, say }: { s: BoardState; say: (m: string) => void }) {
  const code = usePendingInvite()
  const [err, setErr] = useState('')
  const [closed, setClosed] = useState('')
  const headRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (code) headRef.current?.focus() }, [code])

  if (closed) {
    return (
      <div className="lb-card lb-invite" role="alert">
        <p>{closed}</p>
        <div className="buttons"><button type="button" className="secondary" onClick={() => setClosed('')}>OK</button></div>
      </div>
    )
  }
  if (!code) return null

  const join = async () => {
    if (s.busy) return
    setErr('')
    const res = await joinWithCode(code)
    if (res.ok) { clearPendingInvite(); say(`You joined ${res.data.name}.`); return }
    if (FINAL.includes(res.kind)) { clearPendingInvite(); setClosed(closedCopy(res.kind)) } else setErr(failureCopy(res.kind))
  }
  const hidden = !s.me?.profile.visible
  return (
    <div className="lb-card lb-invite" role="group" aria-labelledby="lb-invite-h">
      <h3 id="lb-invite-h" tabIndex={-1} ref={headRef}>You've been invited to join a group</h3>
      <p>Invite code: <span className="lb-invite-code">{showCode(code)}</span></p>
      <p className="note">
        {hidden || !s.me
          ? 'You stay hidden from the group until you choose to show yourself. Only then are your nickname, emoji and weekly score seen by members.'
          : 'Members will see your nickname, emoji and weekly score.'}
        {s.me ? ` Your nickname: ${s.me.profile.nickname}.` : ''}
      </p>
      {err && <p className="lb-error" role="alert"><span aria-hidden="true">! </span>{err}</p>}
      <div className="buttons">
        <button type="button" className="primary" disabled={s.busy} onClick={join}>{s.busy ? 'Joining...' : 'Join this group'}</button>
        <button type="button" className="secondary" disabled={s.busy} onClick={() => { clearPendingInvite(); setErr('') }}>Not now</button>
      </div>
      <p className="note small">Signed in on the app already? Open Settings → Account to sign in there too.</p>
    </div>
  )
}

/**
 * When an invite is waiting but cannot be used right now (accounts or Friends are off, or the learner is signed out and
 * the sign-in screen is not showing), say so calmly instead of silently holding on to it.
 */
export function InviteNotice() {
  const code = usePendingInvite()
  const auth = useAuth()
  if (!code || auth.status === 'loading') return null
  const signedIn = auth.status === 'signed-in'
  let text = ''
  if (!auth.config.accounts) text = "You've been invited to join a group, but accounts aren't available right now. Try the link again later."
  else if (signedIn && !auth.config.leaderboard) text = "You've been invited to join a group, but Friends isn't switched on right now. Try the link again later."
  else if (!signedIn) text = "You've been invited to join a group. Sign in under Settings, Account, and you can join from the Friends tab."
  if (!text) return null
  return (
    <div className="lb-card lb-invite lb-invite-note" role="status">
      <p>{text}</p>
      <div className="buttons"><button type="button" className="secondary" onClick={clearPendingInvite}>Dismiss</button></div>
    </div>
  )
}
