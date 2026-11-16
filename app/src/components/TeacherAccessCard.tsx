import { useCallback, useEffect, useRef, useState } from 'react'
import { useAuth } from '../lib/auth'
import { TEACHER_ACCESS as T } from '../lib/labels'
import { PUNCT } from '../lib/l10n/friends'
import { askFailureCopy, cardState, getMyRequest, MAX_NOTE, sendRequest, type MyRequest } from '../lib/teacher'
import './teachers.css'

/**
 * The quiet "Are you a teacher?" card at the bottom of the Friends tab, for a signed-in person who cannot create groups yet.
 * States: not asked yet / request sent (pending) / declined (calm message, can ask again) / approved (then `onApproved`
 * refreshes the Friends data, which switches the tab to the teacher "Your groups" view). Says nothing while loading or when
 * the server cannot answer (for example before the database migration), so the learner view is never disturbed.
 * Status changes are announced through the polite live region; focus moves to it after a change the person asked for.
 */
export function TeacherAccessCard({ canCreateGroups, onApproved, onOpenInfo }: { canCreateGroups: boolean; onApproved: () => void; onOpenInfo?: () => void }) {
  const auth = useAuth()
  const [mine, setMine] = useState<MyRequest | null>(null)
  const [form, setForm] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [said, setSaid] = useState('')
  const statusRef = useRef<HTMLParagraphElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const askRef = useRef<HTMLButtonElement>(null)
  const approvedSent = useRef(false)

  const refresh = useCallback(async () => {
    const res = await getMyRequest()
    if (res.ok) setMine(res.data)
    return res.ok ? res.data : null
  }, [])

  useEffect(() => {
    if (canCreateGroups) return
    let live = true
    void getMyRequest().then((res) => { if (live && res.ok) setMine(res.data) })
    // Back from another app or tab (the owner may have decided meanwhile): look again while a request is open.
    const onVisible = () => { if (document.visibilityState === 'visible') void getMyRequest().then((res) => { if (live && res.ok) setMine(res.data) }) }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => { live = false; document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible) }
  }, [canCreateGroups])

  const state = cardState(canCreateGroups, mine)

  // Approved while this card is showing: have the Friends data refreshed once, which swaps in the teacher view.
  useEffect(() => {
    if (state === 'approved' && !approvedSent.current) { approvedSent.current = true; setSaid(T.approvedShort); onApproved() }
  }, [state, onApproved])

  useEffect(() => { if (form) noteRef.current?.focus() }, [form])
  // After a request is sent, focus goes to the status line (once the text is in it), so a screen reader hears the result.
  const focusStatus = useRef(false)
  useEffect(() => { if (said && focusStatus.current) { focusStatus.current = false; statusRef.current?.focus() } }, [said])

  if (state === 'hidden') return null

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true); setErr('')
    const res = await sendRequest(note)
    setBusy(false)
    if (res.ok) {
      focusStatus.current = true
      setMine(res.data); setForm(false); setNote(''); setSaid(T.sent)
    } else setErr(askFailureCopy(res.kind))
  }
  const check = async () => {
    setBusy(true)
    const now = await refresh()
    setBusy(false)
    if (now) setSaid(now.status === 'pending' ? T.stillWaiting : now.status === 'declined' ? T.declinedShort : now.status === 'approved' ? T.approvedShort : '')
  }
  const openForm = () => { setErr(''); setSaid(''); setForm(true) }
  const closeForm = () => { setForm(false); setErr(''); setTimeout(() => askRef.current?.focus(), 0) }
  const email = auth.email

  return (
    <section className="ta-card" aria-labelledby="ta-h" data-state={state}>
      <h2 id="ta-h">{T.cardHeading}</h2>
      {state === 'none' && !form && (
        <>
          <p className="note">{T.cardIntro}</p>
          {email && <p className="ta-who">{T.signedInAs(email)}</p>}
          <div className="buttons">
            <button type="button" className="secondary" ref={askRef} onClick={openForm}>{T.ask}</button>
            {onOpenInfo && <button type="button" className="ta-link" onClick={onOpenInfo}>{T.friendsLink}</button>}
          </div>
        </>
      )}
      {(state === 'none' || state === 'declined') && form && (
        <form onSubmit={send}>
          <label className="ta-field">
            <span>{T.noteLabel}</span>
            <textarea ref={noteRef} value={note} maxLength={MAX_NOTE} rows={3} onChange={(e) => { setNote(e.target.value); setErr('') }} aria-describedby="ta-note-help" />
            <span id="ta-note-help" className="note">{T.noteHint} {T.noteCount(note.length)}{PUNCT.stop}</span>
          </label>
          {err && <p className="ta-error" role="alert">{err}</p>}
          <div className="buttons">
            <button type="submit" className="primary" disabled={busy}>{busy ? T.sending : T.send}</button>
            <button type="button" className="secondary" disabled={busy} onClick={closeForm}>{T.cancel}</button>
          </div>
        </form>
      )}
      {state === 'pending' && (
        <>
          <p>{T.pending}</p>
          {mine?.note && <p className="ta-quote"><span className="note">{T.pendingNote}</span> {mine.note}</p>}
          <div className="buttons"><button type="button" className="secondary" disabled={busy} onClick={check}>{T.checkAgain}</button></div>
        </>
      )}
      {state === 'declined' && !form && (
        <>
          <p>{T.declined}</p>
          <div className="buttons"><button type="button" className="secondary" ref={askRef} onClick={openForm}>{T.askAgain}</button></div>
        </>
      )}
      {state === 'approved' && (
        <>
          <p>{T.approved}</p>
          <div className="buttons"><button type="button" className="primary" onClick={onApproved}>{T.showTools}</button></div>
        </>
      )}
      <p className="note ta-status" role="status" aria-live="polite" tabIndex={-1} ref={statusRef}>{said}</p>
    </section>
  )
}
