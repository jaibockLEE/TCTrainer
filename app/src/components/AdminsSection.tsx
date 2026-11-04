import { useEffect, useState } from 'react'
import { addAdmin, adminFailureCopy, listAdmins, removeAdmin, type AdminEntry } from '../lib/admins'
import { isEmail } from './accountModel'
import { TeacherRequests } from './TeacherRequests'

/** Owner only (the Account panel shows it when the server says the role is "super"). */
export function AdminsSection({ say }: { say: (s: string) => void }) {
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
      say(res.data.signedUp === false ? `${email.trim().toLowerCase()} is invited. They become an admin when they first sign in.` : `${email.trim().toLowerCase()} is now an admin.`)
      setEmail('')
      await load()
    } else setErr(adminFailureCopy(res.kind))
  }
  const remove = async (a: AdminEntry) => {
    setBusy(true)
    const res = await removeAdmin(a.email)
    setBusy(false)
    setRemoving(null)
    if (res.ok) { say(`${a.email} is no longer an admin.`); await load() } else setErr(adminFailureCopy(res.kind))
  }

  return (
    <div className="acct-admins">
      <h4>Admins</h4>
      <p className="note">Admins can create Friends groups. Everyone else joins with a code. An invite to an address that has not signed up yet works the first time that address signs in.</p>
      <TeacherRequests say={say} onApproved={() => { void load() }} />
      {err && <p className="acct-error" role="alert"><span aria-hidden="true">! </span>{err}</p>}
      <form className="acct-admin-form" onSubmit={add}>
        <label className="acct-field">
          <span>Admin's email</span>
          <input type="email" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => { setEmail(e.target.value); setErr('') }} />
        </label>
        <div className="buttons"><button type="submit" className="primary" disabled={!valid || busy}>Make admin</button></div>
      </form>
      {admins === null ? <p className="note">Loading admins...</p> : admins.length === 0 ? <p className="note">No admins yet. Only you can create groups.</p> : (
        <ul className="acct-devices">
          {admins.map((a) => (
            <li key={a.email}>
              <div className="acct-admin-who">
                <strong>{a.email}</strong>
                {!a.signedUp && <span className="note small"> Invited, not signed in yet</span>}
                {removing === a.email && <div className="note small">Remove this admin? Groups they made stay as they are.</div>}
              </div>
              {removing === a.email ? (
                <div className="buttons">
                  <button type="button" className="secondary" onClick={() => setRemoving(null)}>Cancel</button>
                  <button type="button" className="danger" disabled={busy} onClick={() => remove(a)}>Remove</button>
                </div>
              ) : (
                <button type="button" className="secondary" disabled={busy} onClick={() => setRemoving(a.email)} aria-label={`Remove admin ${a.email}`}>Remove</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
