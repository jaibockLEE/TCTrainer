import { useEffect, useState } from 'react'
import { addAdmin, adminFailureCopy, listAdmins, removeAdmin, type AdminEntry } from '../lib/admins'
import { isEmail } from './accountModel'
import { TeacherRequests } from './TeacherRequests'
import { ADMINS as T } from '../lib/l10n/friends'

/**
 * Owner only: the Account panel shows it when the server says the role is "super", and Super admin tools has it as its own
 * page (where its headings are one level higher, `headingLevel` 3, under the page's h2).
 */
export function AdminsSection({ say, headingLevel = 4 }: { say: (s: string) => void; headingLevel?: 3 | 4 }) {
  const H = headingLevel === 3 ? 'h3' : 'h4'
  const [admins, setAdmins] = useState<AdminEntry[] | null>(null)
  const [email, setEmail] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [removing, setRemoving] = useState<string | null>(null)

  const load = async () => {
    const res = await listAdmins()
    if (res.ok) { setAdmins(res.data.admins); setErr('') } else setErr(adminFailureCopy(res.kind))
  }
  useEffect(() => {
    let live = true
    void listAdmins().then((res) => {
      if (!live) return
      if (res.ok) setAdmins(res.data.admins); else setErr(adminFailureCopy(res.kind))
    })
    return () => { live = false }
  }, [])

  const valid = isEmail(email.trim())
  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!valid || busy) return
    setBusy(true)
    const res = await addAdmin(email.trim())
    setBusy(false)
    if (res.ok) {
      say(res.data.signedUp === false ? T.invited(email.trim().toLowerCase()) : T.nowAdmin(email.trim().toLowerCase()))
      setEmail('')
      await load()
    } else setErr(adminFailureCopy(res.kind))
  }
  const remove = async (a: AdminEntry) => {
    setBusy(true)
    const res = await removeAdmin(a.email)
    setBusy(false)
    setRemoving(null)
    if (res.ok) { say(T.noLonger(a.email)); await load() } else setErr(adminFailureCopy(res.kind))
  }

  return (
    <div className="acct-admins">
      <H>{T.heading}</H>
      <p className="note">{T.lead}</p>
      <TeacherRequests say={say} onApproved={() => { void load() }} headingLevel={headingLevel} />
      {err && <p className="acct-error" role="alert"><span aria-hidden="true">! </span>{err}</p>}
      <form className="acct-admin-form" onSubmit={add}>
        <label className="acct-field">
          <span>{T.email}</span>
          <input type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => { setEmail(e.target.value); setErr('') }} />
        </label>
        <div className="buttons"><button type="submit" className="primary" disabled={!valid || busy}>{T.make}</button></div>
      </form>
      {admins === null ? <p className="note">{T.loading}</p> : admins.length === 0 ? <p className="note">{T.none}</p> : (
        <ul className="acct-devices">
          {admins.map((a) => (
            <li key={a.email}>
              <div className="acct-admin-who">
                <strong>{a.email}</strong>
                {!a.signedUp && <span className="note small">{T.invitedTag}</span>}
                {removing === a.email && <div className="note small">{T.removeConfirm}</div>}
              </div>
              {removing === a.email ? (
                <div className="buttons">
                  <button type="button" className="secondary" onClick={() => setRemoving(null)}>{T.cancel}</button>
                  <button type="button" className="danger" disabled={busy} onClick={() => remove(a)}>{T.remove}</button>
                </div>
              ) : (
                <button type="button" className="secondary" disabled={busy} onClick={() => setRemoving(a.email)} aria-label={T.removeAria(a.email)}>{T.remove}</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
