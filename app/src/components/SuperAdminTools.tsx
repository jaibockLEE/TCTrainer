import { useEffect, useState } from 'react'
import { adminFailureCopy } from '../lib/admins'
import { ageText, listUsers, pageCount, sinceText, type UserInfo, type UserPage, type UserSort } from '../lib/adminUsers'
import { SUPER } from '../lib/labels'
import { PageShell } from './AdminTools'
import { FeedbackInbox } from './FeedbackInbox'
import { Problem } from './lbParts'
import { roleLabel } from './leaderboardModel'
import './leaderboard.css'

const fmtDate = (ms: number): string => {
  if (!ms) return 'unknown'
  try { return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) } catch { return 'unknown' }
}
const globalRole = (r: UserInfo['role']) => (r === 'super' ? 'Super admin' : r === 'admin' ? 'Admin' : 'User')

/**
 * The owner's read-only list of everyone who has registered: search by email or nickname, sort by newest or last active,
 * 50 per page (server side), and a detail panel per person. Nothing here changes any data.
 */
export function SuperAdminTools({ onBack }: { onBack: () => void }) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<UserSort>('newest')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<UserPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  const [open, setOpen] = useState<string | null>(null)
  const [now, setNow] = useState(0)

  // Typing waits a moment before searching, and a new search starts at page 1.
  useEffect(() => {
    const t = window.setTimeout(() => { if (text.trim() !== query) { setQuery(text.trim()); setPage(1) } }, 300)
    return () => window.clearTimeout(t)
  }, [text, query])

  useEffect(() => {
    let live = true
    setLoading(true); setErr('')
    void listUsers(query, sort, page).then((res) => {
      if (!live) return
      setNow(Date.now())
      if (res.ok) { setData(res.data); setOpen(null) } else setErr(res.kind === 'forbidden' ? 'Only the owner can open this page.' : adminFailureCopy(res.kind))
      setLoading(false)
    })
    return () => { live = false }
  }, [query, sort, page, tick])

  const total = data?.total ?? 0
  const size = data?.pageSize ?? 50
  const pages = pageCount(total, size)
  const first = total === 0 ? 0 : (page - 1) * size + 1
  const last = Math.min(total, page * size)
  const status = loading ? SUPER.loading : err ? SUPER.failed : total === 0 ? SUPER.none : `Showing ${first} to ${last} of ${total} people.`

  return (
    <PageShell id="lb-super-h" title={SUPER.tools} back={SUPER.back} onBack={onBack}>
      <p className="note">{SUPER.privacy}</p>
      <div className="lb-super-controls">
        <label className="lb-field">
          <span>{SUPER.search}</span>
          <input type="search" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80} />
        </label>
        <label className="lb-field lb-select">
          <span>{SUPER.sort}</span>
          <select value={sort} onChange={(e) => { setSort(e.target.value as UserSort); setPage(1) }}>
            <option value="newest">{SUPER.sortNewest}</option>
            <option value="active">{SUPER.sortActive}</option>
          </select>
        </label>
      </div>
      <p className="note lb-super-status" role="status" aria-live="polite">{status}</p>
      {err && !loading && (
        <div>
          <Problem>{err}</Problem>
          <div className="buttons"><button type="button" className="secondary" onClick={() => setTick((n) => n + 1)}>{SUPER.retry}</button></div>
        </div>
      )}
      {data && data.users.length > 0 && (
        <ul className="lb-people" aria-label="Registered people" aria-busy={loading}>
          {data.users.map((u) => {
            const isOpen = open === u.id
            return (
              <li key={u.id}>
                <button type="button" className="lb-m-row lb-person" id={`lb-person-${u.id}`} aria-expanded={isOpen} aria-controls={`lb-pd-${u.id}`} onClick={() => setOpen(isOpen ? null : u.id)}>
                  <span className="lb-m-name">
                    <span aria-hidden="true">{u.avatar}</span> <strong>{u.nickname}</strong>
                    <span className="lb-person-mail">{u.email}</span>
                    <span className="note small lb-person-line">{globalRole(u.role)}. Last active {sinceText(u.lastActive, now || u.lastActive)}. {SUPER.overall[u.boardStatus]}.</span>
                  </span>
                  <span className="lb-m-caret" aria-hidden="true">{isOpen ? '▴' : '▾'}</span>
                </button>
                {isOpen && <PersonDetail u={u} now={now || u.lastActive} />}
              </li>
            )
          })}
        </ul>
      )}
      {data && total > 0 && (
        <nav className="lb-pager" aria-label="Pages">
          <button type="button" className="secondary" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>{SUPER.prev}</button>
          <span className="note" aria-current="page">Page {page} of {pages}</span>
          <button type="button" className="secondary" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>{SUPER.next}</button>
        </nav>
      )}
      <FeedbackInbox />
    </PageShell>
  )
}

function PersonDetail({ u, now }: { u: UserInfo; now: number }) {
  return (
    <div className="lb-m-panel lb-person-detail" id={`lb-pd-${u.id}`} role="group" aria-label={`Details for ${u.nickname}`}>
      <dl className="lb-dl">
        <div><dt>Nickname</dt><dd>{u.nickname}</dd></div>
        <div><dt>Email</dt><dd className="lb-person-mail-full">{u.email}</dd></div>
        <div><dt>Registered</dt><dd>{fmtDate(u.created)} ({ageText(u.accountAgeDays)} ago)</dd></div>
        <div><dt>Last active</dt><dd>{fmtDate(u.lastActive)} ({sinceText(u.lastActive, now)})</dd></div>
        <div><dt>Devices signed in</dt><dd>{u.deviceCount}</dd></div>
        <div><dt>Role</dt><dd>{globalRole(u.role)}</dd></div>
        <div><dt>Board</dt><dd>{SUPER.overall[u.boardStatus]}</dd></div>
        {u.teacherRequest && <div><dt>Teacher access</dt><dd>{SUPER.request[u.teacherRequest.status].replace('Teacher access: ', '')} (asked {fmtDate(u.teacherRequest.created)})</dd></div>}
      </dl>
      <h3 className="lb-person-h">Groups</h3>
      {u.groups.length === 0
        ? <p className="note small">Not in any group.</p>
        : (
          <ul className="lb-person-groups">
            {u.groups.map((g) => (
              <li key={g.id}>
                <strong>{g.name}</strong> <span className="lb-tag">{roleLabel(g.role)}</span>
                <span className="note small lb-person-line">{g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}. {SUPER.standing[g.standing]}.</span>
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}
