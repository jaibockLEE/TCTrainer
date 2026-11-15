import { useEffect, useId, useState } from 'react'
import {
  deleteFeedback, FEEDBACK_CATEGORY_LABELS, inboxFailureCopy, listFeedback, markFeedbackRead, type FeedbackItem, type FeedbackPage,
} from '../lib/feedback'
import { pageCount } from '../lib/adminUsers'
import { Problem } from './lbParts'
import './feedback.css'

const fmtWhen = (ms: number): string => {
  if (!ms) return 'unknown date'
  try { return new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) } catch { return 'unknown date' }
}

/**
 * The owner's feedback inbox inside Super admin tools: closed until opened (so nothing is fetched otherwise), newest
 * first, 50 per page, with Mark as read / Mark as unread and Delete. The server enforces the super-admin role.
 * Messages are shown as plain text through React (escaped); line breaks are kept with CSS, never with HTML.
 */
export function FeedbackInbox() {
  const ids = useId()
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState(1)
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [data, setData] = useState<FeedbackPage | null>(null)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let live = true
    setLoading(true); setErr('')
    void listFeedback(page, unreadOnly).then((res) => {
      if (!live) return
      if (res.ok) {
        // A page emptied by deletes moves back one page.
        if (res.data.items.length === 0 && page > 1) setPage(page - 1)
        setData(res.data)
      } else setErr(inboxFailureCopy(res.kind))
      setLoading(false)
    })
    return () => { live = false }
  }, [open, page, unreadOnly, tick])

  async function toggleRead(item: FeedbackItem) {
    setBusy(item.id); setErr('')
    const res = await markFeedbackRead(item.id, !item.read)
    setBusy(null)
    if (!res.ok) { setErr(inboxFailureCopy(res.kind)); return }
    setTick((n) => n + 1)
  }

  async function remove(item: FeedbackItem) {
    setBusy(item.id); setErr('')
    const res = await deleteFeedback(item.id)
    setBusy(null); setConfirmDelete(null)
    if (!res.ok && res.kind !== 'not_found') { setErr(inboxFailureCopy(res.kind)); return }
    setTick((n) => n + 1)
  }

  const total = data?.total ?? 0
  const pages = pageCount(total, data?.pageSize ?? 50)
  const status = loading ? 'Loading feedback...' : err ? '' : !data ? '' : total === 0 ? (unreadOnly ? 'No unread feedback.' : 'No feedback yet.') : `${total} ${unreadOnly ? 'unread' : 'in total'}, ${data.unread} unread.`

  return (
    <section className="fb-inbox" aria-labelledby={`${ids}-h`}>
      <h3 id={`${ids}-h`} className="lb-person-h">Feedback</h3>
      <button type="button" className="secondary fb-inbox-toggle" aria-expanded={open} aria-controls={`${ids}-body`} onClick={() => setOpen(!open)}>
        {open ? 'Hide feedback' : 'Show feedback'}
      </button>
      {open && (
        <div id={`${ids}-body`}>
          <p className="note">Written by learners. Treat it as plain text: it has not been checked.</p>
          <div className="fb-controls">
            <label><input type="checkbox" checked={unreadOnly} onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1) }} /> Unread only</label>
            <button type="button" className="secondary" disabled={loading} onClick={() => setTick((n) => n + 1)}>Refresh</button>
          </div>
          <p className="note" role="status" aria-live="polite">{status}</p>
          {err && !loading && (
            <div>
              <Problem>{err}</Problem>
              <div className="buttons"><button type="button" className="secondary" onClick={() => setTick((n) => n + 1)}>Try again</button></div>
            </div>
          )}
          {data && data.items.length > 0 && (
            <ul className="fb-list" aria-label="Feedback messages" aria-busy={loading}>
              {data.items.map((f) => (
                <li key={f.id} className={f.read ? 'fb-item' : 'fb-item fb-item-unread'}>
                  <p className="fb-meta">
                    {fmtWhen(f.created)} · {FEEDBACK_CATEGORY_LABELS[f.category]} · {f.signedIn ? 'Signed in' : 'Signed out'}{f.read ? '' : ' · Unread'}
                  </p>
                  <p className="fb-message">{f.message}</p>
                  {(f.appVersion || f.lang || f.userAgent) && (
                    <p className="note small fb-tech">
                      {[f.appVersion && `Version ${f.appVersion}`, f.lang && `Language ${f.lang}`, f.userAgent].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <div className="fb-actions">
                    <button type="button" className="secondary" disabled={busy === f.id} onClick={() => void toggleRead(f)}>{f.read ? 'Mark as unread' : 'Mark as read'}</button>
                    {confirmDelete === f.id ? (
                      <>
                        <button type="button" className="danger" disabled={busy === f.id} onClick={() => void remove(f)}>Yes, delete</button>
                        <button type="button" className="secondary" disabled={busy === f.id} onClick={() => setConfirmDelete(null)}>Keep</button>
                      </>
                    ) : (
                      <button type="button" className="secondary" disabled={busy === f.id} onClick={() => setConfirmDelete(f.id)}>Delete</button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {data && total > 0 && pages > 1 && (
            <nav className="lb-pager" aria-label="Feedback pages">
              <button type="button" className="secondary" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Previous page</button>
              <span className="note" aria-current="page">Page {page} of {pages}</span>
              <button type="button" className="secondary" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>Next page</button>
            </nav>
          )}
        </div>
      )}
    </section>
  )
}
