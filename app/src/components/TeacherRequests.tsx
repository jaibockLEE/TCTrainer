import { useEffect, useRef, useState } from 'react'
import { TEACHER_ACCESS as T } from '../lib/labels'
import { PUNCT, TEACHERS } from '../lib/l10n/friends'
import { approveRequest, declineRequest, decideFailureCopy, formatWhen, listTeacherRequests, type TeacherRequest } from '../lib/teacher'
import './teachers.css'

/**
 * Owner only (inside the Admins section): people who asked for teacher access. Shows each person's nickname, full email, note and
 * date (the owner needs to know who is asking; nobody else sees this). Approve makes them an admin; Decline closes the request.
 * The count and every outcome are announced in a polite live region. Buttons are 44px.
 */
export function TeacherRequests({ say, onApproved, headingLevel = 4 }: { say: (s: string) => void; onApproved?: () => void; headingLevel?: 3 | 4 }) {
  const H = headingLevel === 3 ? 'h3' : 'h4'
  const [list, setList] = useState<TeacherRequest[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState('')
  const headRef = useRef<HTMLHeadingElement>(null)

  const load = async () => {
    const res = await listTeacherRequests()
    if (res.ok) { setList(res.data); setErr('') } else setErr(res.kind === 'network' ? decideFailureCopy('network') : T.listFailed)
    return res.ok
  }
  useEffect(() => {
    let live = true
    void listTeacherRequests().then((res) => {
      if (!live) return
      if (res.ok) setList(res.data); else setErr(res.kind === 'network' ? decideFailureCopy('network') : T.listFailed)
    })
    return () => { live = false }
  }, [])

  const who = (r: TeacherRequest) => r.nickname || r.email
  const decide = async (r: TeacherRequest, approve: boolean) => {
    if (busy) return
    setBusy(r.id); setErr('')
    const res = approve ? await approveRequest(r.id) : await declineRequest(r.id)
    setBusy(null)
    if (res.ok) {
      const text = approve ? T.approvedMsg(who(r)) : T.declinedMsg(who(r))
      setList((l) => (l ?? []).filter((x) => x.id !== r.id))
      setMsg(text); say(text)
      if (approve) onApproved?.()
      // The row that held focus is gone: hand focus to the heading so it is not lost.
      setTimeout(() => headRef.current?.focus(), 0)
    } else {
      // The list is reloaded first (it clears any old message), then the reason is shown.
      if (res.kind === 'not_found') await load()
      setErr(decideFailureCopy(res.kind))
    }
  }

  const count = list === null ? '' : T.listCount(list.length)
  return (
    <section className="acct-requests" aria-labelledby="req-h">
      <H id="req-h" tabIndex={-1} ref={headRef}>{T.listHeading}{count && <> <span className="req-count">{PUNCT.open}{count}{PUNCT.close}</span></>}</H>
      <p className="note">{T.listNote}</p>
      <p className="note" role="status" aria-live="polite">{msg}</p>
      {err && <p className="acct-error" role="alert"><span aria-hidden="true">! </span>{err}</p>}
      {list === null ? (!err && <p className="note">{T.listLoading}</p>) : list.length === 0 ? <p className="note">{T.listEmpty}</p> : (
        <ul>
          {list.map((r) => (
            <li key={r.id}>
              <div className="req-who">
                <strong>{r.nickname || TEACHERS.newTeacher}</strong>
                <span className="req-email">{r.email}</span>
                <p className="req-note">{r.note || T.noNote}</p>
                <span className="req-when">{formatWhen(r.created)}</span>
              </div>
              <div className="buttons">
                <button type="button" className="primary" disabled={busy !== null} aria-label={`${T.approve}, ${who(r)}, ${r.email}`} onClick={() => decide(r, true)}>{T.approve}</button>
                <button type="button" className="secondary" disabled={busy !== null} aria-label={`${T.decline}, ${who(r)}, ${r.email}`} onClick={() => decide(r, false)}>{T.decline}</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
