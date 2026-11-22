import { useEffect, useState } from 'react'
import { adminFailureCopy } from '../lib/admins'
import { ageText, listUsers, pageCount, sinceText, type UserInfo, type UserPage, type UserSort } from '../lib/adminUsers'
import { listFeedback } from '../lib/feedback'
import { SUPER } from '../lib/labels'
import { PEOPLE as P, PUNCT, dateLocale } from '../lib/l10n/friends'
import { AdminInvitesPage } from './AdminInvites'
import { AdminsSection } from './AdminsSection'
import { PageRow, PageShell, useRowFocusOnReturn } from './AdminTools'
import { FeedbackInbox } from './FeedbackInbox'
import { Problem } from './lbParts'
import { roleLabel, type SuperSub } from './leaderboardModel'
import './settings.css'
import './account.css'
import './leaderboard.css'

const SUB_TITLE: Record<SuperSub, string> = { people: SUPER.people, feedback: SUPER.feedback, admins: SUPER.admins, invites: SUPER.invites }

const fmtDate = (ms: number): string => {
  if (!ms) return P.unknown
  try { return new Date(ms).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' }) } catch { return P.unknown }
}
const globalRole = (r: UserInfo['role']) => (r === 'super' ? P.superAdmin : r === 'admin' ? P.admin : P.user)

/**
 * Super admin tools (the owner only) as pages, like Admin tools: the list page has one row per tool; People, Feedback,
 * Admins and teacher requests, and Admin invites each open their own page. Back from a tool returns to the list with focus on the row it came
 * from; Back from the list returns to Friends.
 */
export function SuperAdminTools({ sub, onOpen, onBack, say }: { sub: SuperSub | null; onOpen: (sub: SuperSub) => void; onBack: () => void; say: (m: string) => void }) {
  useRowFocusOnReturn(sub)
  // The Feedback row says how many messages are unread: one small read of the inbox's first page each time the list shows.
  const [unread, setUnread] = useState<number | null>(null)
  useEffect(() => {
    if (sub) return
    let live = true
    void listFeedback(1, false).then((res) => { if (live && res.ok) setUnread(res.data.unread) })
    return () => { live = false }
  }, [sub])

  if (sub) {
    return (
      <PageShell key={sub} id="lb-super-sub-h" title={SUB_TITLE[sub]} back={SUPER.backToTools} onBack={onBack}>
        {sub === 'people' && <PeoplePage />}
        {sub === 'feedback' && <FeedbackInbox />}
        {sub === 'admins' && <div className="lb-super-admins"><AdminsSection say={say} headingLevel={3} /></div>}
        {sub === 'invites' && <AdminInvitesPage say={say} />}
      </PageShell>
    )
  }
  return (
    <PageShell id="lb-super-h" title={SUPER.tools} back={SUPER.back} onBack={onBack}>
      <p className="note">{SUPER.privacy}</p>
      <ul className="settings-rows lb-admin-rows" aria-label={SUPER.tools}>
        <PageRow rowId="people" title={SUPER.people} sub={SUPER.peopleSub} onOpen={() => onOpen('people')} />
        <PageRow rowId="feedback" title={SUPER.feedback} sub={unread === null ? SUPER.feedbackSub : SUPER.feedbackUnread(unread)} onOpen={() => onOpen('feedback')} />
        <PageRow rowId="admins" title={SUPER.admins} sub={SUPER.adminsSub} onOpen={() => onOpen('admins')} />
        <PageRow rowId="invites" title={SUPER.invites} sub={SUPER.invitesSub} onOpen={() => onOpen('invites')} />
      </ul>
    </PageShell>
  )
}

/**
 * The owner's read-only list of everyone who has registered: search by email or nickname, sort by newest or last active,
 * 50 per page (server side), and a detail panel per person. Nothing here changes any data.
 */
function PeoplePage() {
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
      if (res.ok) { setData(res.data); setOpen(null) } else setErr(res.kind === 'forbidden' ? P.ownerOnly : adminFailureCopy(res.kind))
      setLoading(false)
    })
    return () => { live = false }
  }, [query, sort, page, tick])

  const total = data?.total ?? 0
  const size = data?.pageSize ?? 50
  const pages = pageCount(total, size)
  const first = total === 0 ? 0 : (page - 1) * size + 1
  const last = Math.min(total, page * size)
  const status = loading ? SUPER.loading : err ? SUPER.failed : total === 0 ? SUPER.none : P.showing(first, last, total)

  return (
    <div className="lb-super-people">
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
        <ul className="lb-people" aria-label={P.list} aria-busy={loading}>
          {data.users.map((u) => {
            const isOpen = open === u.id
            return (
              <li key={u.id}>
                <button type="button" className="lb-m-row lb-person" id={`lb-person-${u.id}`} aria-expanded={isOpen} aria-controls={`lb-pd-${u.id}`} onClick={() => setOpen(isOpen ? null : u.id)}>
                  <span className="lb-m-name">
                    <span aria-hidden="true">{u.avatar}</span> <strong>{u.nickname}</strong>
                    <span className="lb-person-mail">{u.email}</span>
                    <span className="note small lb-person-line">{P.line(globalRole(u.role), sinceText(u.lastActive, now || u.lastActive), SUPER.overall[u.boardStatus])}</span>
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
        <nav className="lb-pager" aria-label={P.pages}>
          <button type="button" className="secondary" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>{SUPER.prev}</button>
          <span className="note" aria-current="page">{P.page(page, pages)}</span>
          <button type="button" className="secondary" disabled={page >= pages || loading} onClick={() => setPage(page + 1)}>{SUPER.next}</button>
        </nav>
      )}
    </div>
  )
}

function PersonDetail({ u, now }: { u: UserInfo; now: number }) {
  return (
    <div className="lb-m-panel lb-person-detail" id={`lb-pd-${u.id}`} role="group" aria-label={P.details(u.nickname)}>
      <dl className="lb-dl">
        <div><dt>{P.nickname}</dt><dd>{u.nickname}</dd></div>
        <div><dt>{P.email}</dt><dd className="lb-person-mail-full">{u.email}</dd></div>
        <div><dt>{P.registered}</dt><dd>{fmtDate(u.created)} {P.ago(ageText(u.accountAgeDays))}</dd></div>
        <div><dt>{P.lastActive}</dt><dd>{fmtDate(u.lastActive)} {PUNCT.open}{sinceText(u.lastActive, now)}{PUNCT.close}</dd></div>
        <div><dt>{P.devices}</dt><dd>{u.deviceCount}</dd></div>
        <div><dt>{P.role}</dt><dd>{globalRole(u.role)}</dd></div>
        <div><dt>{P.board}</dt><dd>{SUPER.overall[u.boardStatus]}</dd></div>
        {u.teacherRequest && <div><dt>{P.teacherAccess}</dt><dd>{SUPER.request[u.teacherRequest.status].replace(P.requestPrefix, '')} {P.asked(fmtDate(u.teacherRequest.created))}</dd></div>}
      </dl>
      <h3 className="lb-person-h">{P.groups}</h3>
      {u.groups.length === 0
        ? <p className="note small">{P.noGroups}</p>
        : (
          <ul className="lb-person-groups">
            {u.groups.map((g) => (
              <li key={g.id}>
                <strong>{g.name}</strong> <span className="lb-tag">{roleLabel(g.role)}</span>
                <span className="note small lb-person-line">{P.groupLine(g.memberCount, SUPER.standing[g.standing])}</span>
              </li>
            ))}
          </ul>
        )}
    </div>
  )
}
