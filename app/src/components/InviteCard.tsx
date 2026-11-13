import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { clearPendingInvite, usePendingInvite } from '../lib/invite'
import { joinWithCode, type BoardFailure, type BoardState } from '../lib/leaderboard'
import { ownNickStart, cleanName, failureCopy, joinAvatar, joinNickname, joinNotice, nicknameProblem, showCode } from './leaderboardModel'
import { JoinIdentity } from './JoinIdentity'
import './leaderboard.css'

/** Failures that mean this link cannot work, so it is forgotten (a network or rate problem keeps it for another try). */
const FINAL: BoardFailure[] = ['bad_code', 'full', 'limit', 'off', 'forbidden', 'bad_request']

const closedCopy = (kind: BoardFailure): string =>
  kind === 'bad_code' ? 'This invite link is no longer valid. It may have been replaced. Ask for a new link.'
    : kind === 'off' ? "Friends groups aren't switched on right now, so the invite could not be used."
    : failureCopy(kind)

/**
 * "Join this group": shown on the Friends tab for a signed-in learner with a pending invite link. The group's name is
 * not shown until the server has accepted the code. Joining shows the learner to the group (said plainly first; there is no tick box).
 */
export function InviteCard({ s, say }: { s: BoardState; say: (m: string) => void }) {
  const code = usePendingInvite()
  const [err, setErr] = useState('')
  const [closed, setClosed] = useState('')
  // null = the learner has not touched the field: it shows (and keeps) their current nickname.
  const [draft, setDraft] = useState<string | null>(null)
  const [avDraft, setAvDraft] = useState<string | null>(null)
  const nickRef = useRef<HTMLInputElement>(null)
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

  const p = s.me?.profile
  const choose = !!p?.customNamesAllowed
  const nick = draft ?? ownNickStart(p)
  const problem = choose ? nicknameProblem(nick) : ''
  const shownNick = choose ? cleanName(nick) || p?.nickname : p?.nickname
  const avatar = avDraft ?? p?.avatar ?? ''

  const join = async () => {
    if (s.busy || problem) return
    setErr('')
    const sent = joinNickname(s.me, draft)
    const sentAv = joinAvatar(s.me, avDraft)
    const res = await joinWithCode(code, sent, sentAv)
    if (res.ok) { clearPendingInvite(); say(`You joined ${res.data.name}.`); return }
    // A refused nickname must not throw the invite away: the link is fine, the name needs another try.
    if (res.kind === 'bad_request' && (sent || sentAv)) {
      setErr(sent && sentAv ? 'That nickname or emoji cannot be used. Please try another.' : sent ? 'That nickname cannot be used. Please try another one.' : 'That emoji cannot be used. Please pick another one.')
      if (sent) nickRef.current?.focus()
      return
    }
    if (FINAL.includes(res.kind)) { clearPendingInvite(); setClosed(closedCopy(res.kind)) } else setErr(failureCopy(res.kind))
  }
  return (
    <div className="lb-card lb-invite" role="group" aria-labelledby="lb-invite-h">
      <h2 id="lb-invite-h" tabIndex={-1} ref={headRef}>You've been invited to join a group</h2>
      <p>Invite code: <span className="lb-invite-code">{showCode(code)}</span></p>
      {p && <JoinIdentity id="lb-invite" profile={p} nick={nick} avatar={avatar} nickRef={nickRef} onNick={(v) => { setDraft(v); setErr('') }} onAvatar={(a) => { setAvDraft(a); setErr('') }} />}
      <p className="lb-join-notice">{joinNotice(shownNick, avatar)}</p>
      {err && <p className="lb-error" role="alert"><span aria-hidden="true">! </span>{err}</p>}
      <div className="buttons">
        <button type="button" className="primary" disabled={s.busy || !!problem} onClick={join}>{s.busy ? 'Joining...' : 'Join this group'}</button>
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
