import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  createNewGroup, deleteMyData, joinWithCode, leaveGroup, getBoardState, listManagedGroups, OPEN_REFRESH_MS, refreshBoard, reportNickname,
  saveProfile, select, useLeaderboard,
  type BoardGroup, type BoardMe, type BoardRow, type BoardState, type BoardView, type ManagedGroup,
} from '../lib/leaderboard'
import {
  CODE_LENGTH, asOfText, canAddGroup, canAdmin, cleanName, codeComplete, daysText, failureCopy, joinAvatar, joinNickname, joinNotice, ownNickStart, membersLine, nameProblem, nicknameProblem,
  normaliseCode, rankText, roleLabel, routeAtLevel, routeDepth, routeUp, screenFor, segmentRows, showCode, weekHeadline,
  type AdminSub, type FriendsRoute,
} from './leaderboardModel'
import { AdminTools } from './AdminTools'
import { SuperAdminTools } from './SuperAdminTools'
import { useDepthHistory } from './useDepthHistory'
import { CodePanel, Confirm, Problem, focusSoon } from './lbParts'
import { ADMIN, SUPER } from '../lib/labels'
import { FOCUS_EXPLAINER, focusOn } from './focusModel'
import { TEACHER } from '../lib/labels'
import { BOARD as B } from '../lib/l10n/friends'
import { markShared, readShared } from './teacherModel'
import { InviteCard } from './InviteCard'
import { TeacherAccessCard } from './TeacherAccessCard'
import { JoinIdentity } from './JoinIdentity'
import './leaderboard.css'

interface ProfileDraft { avatar: string; nickname: string }

function ProfileFields({ me, draft, onChange, idPrefix }: { me: BoardMe; draft: ProfileDraft; onChange: (d: ProfileDraft) => void; idPrefix: string }) {
  const p = me.profile
  const problem = p.customNamesAllowed && draft.nickname.trim() ? nameProblem(draft.nickname, 20) : ''
  return (
    <div className="lb-profile">
      <p>
        {B.yourNickname}<strong>{cleanName(draft.nickname) && p.customNamesAllowed ? cleanName(draft.nickname) : p.defaultNickname}</strong>
        <span className="note small"> {p.customNamesAllowed ? '' : B.madeUp}</span>
      </p>
      {p.customNamesAllowed && (
        <label className="lb-field">
          <span>{B.ownNickname}</span>
          <input
            value={draft.nickname} onChange={(e) => onChange({ ...draft, nickname: e.target.value })} maxLength={40} autoComplete="off"
            spellCheck={false} aria-invalid={!!problem} aria-describedby={`${idPrefix}-nick-help`}
          />
          <span id={`${idPrefix}-nick-help`} className="note small">{problem || B.ownNicknameHelp}</span>
        </label>
      )}
      <fieldset className="lb-emoji-set">
        <legend>{B.yourEmoji}</legend>
        <div className="lb-emoji-grid" role="radiogroup" aria-label={B.yourEmoji}>
          {me.avatars.map((a) => (
            <label key={a} className="lb-emoji">
              <input type="radio" name={`${idPrefix}-avatar`} value={a} checked={draft.avatar === a} onChange={() => onChange({ ...draft, avatar: a })} />
              <span aria-hidden="true">{a}</span>
              <span className="visually-hidden">{a}</span>
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  )
}

const patchFrom = (me: BoardMe, d: ProfileDraft) => ({
  avatar: d.avatar,
  ...(me.profile.customNamesAllowed ? { nickname: cleanName(d.nickname) || null } : {}),
})
const draftOf = (me: BoardMe): ProfileDraft => ({ avatar: me.profile.avatar, nickname: me.profile.customNickname ? me.profile.nickname : '' })
const draftInvalid = (me: BoardMe, d: ProfileDraft) => me.profile.customNamesAllowed && !!d.nickname.trim() && !!nameProblem(d.nickname, 20)

// ---- join or create -----------------------------------------------------------------------------

function JoinForm({ s, say, headId }: { s: BoardState; say: (m: string) => void; headId?: string }) {
  const [code, setCode] = useState('')
  const [err, setErr] = useState<string>('')
  // null = untouched: the field shows (and keeps) the learner's current nickname.
  const [draft, setDraft] = useState<string | null>(null)
  const [avDraft, setAvDraft] = useState<string | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const nickRef = useRef<HTMLInputElement>(null)
  const p = s.me?.profile
  const choose = !!p?.customNamesAllowed
  const nick = draft ?? ownNickStart(p)
  const avatar = avDraft ?? p?.avatar ?? ''
  const problem = choose ? nicknameProblem(nick) : ''
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!codeComplete(code) || s.busy || problem) return
    setErr('')
    const sent = joinNickname(s.me, draft)
    const sentAv = joinAvatar(s.me, avDraft)
    const res = await joinWithCode(code, sent, sentAv)
    if (res.ok) { say(B.joined(res.data.name)); setCode(''); setDraft(null); setAvDraft(null) }
    else if (res.kind === 'bad_request' && (sent || sentAv)) {
      setErr(sent && sentAv ? B.badNickAndEmoji : sent ? B.badNick : B.badEmoji)
      if (sent) nickRef.current?.focus()
    }
    else setErr(failureCopy(res.kind))
  }
  return (
    <form className="lb-card lb-form" onSubmit={submit}>
      <h2 id={headId} tabIndex={headId ? -1 : undefined}>{TEACHER.joinWithCode}</h2>
      <label className="lb-field">
        <span>{B.groupCode(CODE_LENGTH)}</span>
        <input
          className="lb-code" value={showCode(code)} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          aria-describedby="lb-join-help"
          onChange={(e) => {
            const v = normaliseCode(e.target.value)
            setCode(v)
            setErr('')
            if (v.length === CODE_LENGTH) focusSoon(btn.current)
          }}
        />
      </label>
      <p id="lb-join-help" className="note small">{B.codeHelp}</p>
      {p && <JoinIdentity id="lb-join" profile={p} nick={nick} avatar={avatar} nickRef={nickRef} onNick={(v) => { setDraft(v); setErr('') }} onAvatar={(a) => { setAvDraft(a); setErr('') }} />}
      <p className="lb-join-notice">{joinNotice((choose ? cleanName(nick) : '') || p?.nickname, avatar)}</p>
      <Problem>{err}</Problem>
      <div className="buttons">
        <button ref={btn} type="submit" className="primary" disabled={!codeComplete(code) || s.busy || !!problem}>{s.busy ? B.joining : B.joinGroup}</button>
      </div>
    </form>
  )
}

function CreateForm({ s, onCreated, inline = false }: { s: BoardState; onCreated: (code: string, name: string, id: string) => void; inline?: boolean }) {
  const [name, setName] = useState('')
  const [err, setErr] = useState('')
  const problem = name.trim() ? nameProblem(name, 30) : ''
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (s.busy || !name.trim() || problem) return
    setErr('')
    const res = await createNewGroup(cleanName(name))
    if (res.ok) { onCreated(res.data.code, res.data.group.name, res.data.group.id); setName('') } else setErr(res.kind === 'forbidden' ? B.onlyAdminsCreate : failureCopy(res.kind))
  }
  return (
    <form className={inline ? 'lb-form lb-form-inline' : 'lb-card lb-form'} onSubmit={submit}>
      {!inline && <h2>{TEACHER.createGroup}</h2>}
      <label className="lb-field">
        <span>{B.groupName}</span>
        <input value={name} onChange={(e) => { setName(e.target.value); setErr('') }} maxLength={60} autoComplete="off" aria-invalid={!!problem} aria-describedby="lb-create-help" />
      </label>
      <p id="lb-create-help" className="note small">{problem || B.groupNameHelp}</p>
      <Problem>{err}</Problem>
      <div className="buttons">
        <button type="submit" className="primary" disabled={s.busy || !name.trim() || !!problem}>{s.busy ? B.creating : B.createGroup}</button>
      </div>
    </form>
  )
}

function GroupsEntry({ s, me, say, onCreated, onBack }: { s: BoardState; me: BoardMe; say: (m: string) => void; onCreated: (code: string, name: string, id: string) => void; onBack?: () => void }) {
  return (
    <>
      <h2 id="lb-step-h" tabIndex={-1}>{onBack ? B.addAnother : B.findGroup}</h2>
      {!onBack && <p>{me.canCreateGroups ? B.findLeadCreate : B.findLead}</p>}
      <JoinForm s={s} say={say} />
      {me.canCreateGroups && <CreateForm s={s} onCreated={onCreated} />}
      {onBack && <div className="buttons"><button type="button" className="secondary" onClick={onBack}>{B.back}</button></div>}
    </>
  )
}

// ---- the board ----------------------------------------------------------------------------------

function BoardTable({ s, group, now, say }: { s: BoardState; group: BoardGroup; now: number; say: (m: string) => void }) {
  const board = s.board!
  const [reporting, setReporting] = useState<string | null>(null)
  const anyRank = board.rows.some((r) => r.rank !== undefined)
  const steady = board.view === 'steady'
  const focus = board.view === 'focus'
  const cols = (anyRank ? 4 : 3) + (focus ? 0 : 1)
  const doReport = async (r: BoardRow) => {
    const res = await reportNickname(group.id, r.key)
    setReporting(null)
    say(res.ok ? B.reportThanks : failureCopy(res.kind))
  }
  const segs = segmentRows(board.rows)
  const caption = B.caption(steady ? 'days' : focus ? 'focus' : 'xp', group.name, weekHeadline(board.week, now))
  return (
    <div className="lb-table-wrap">
      <table className="lb-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {anyRank && <th scope="col" className="lb-rank">{B.rank}</th>}
            <th scope="col">{B.learner}</th>
            <th scope="col" className={`lb-num${steady ? '' : ' lb-main'}`}>{B.xp}</th>
            {!focus && <th scope="col" className={`lb-num${steady ? ' lb-main' : ''}`}>{B.days}</th>}
            <th scope="col" className="lb-act"><span className="visually-hidden">{B.actions}</span></th>
          </tr>
        </thead>
        <tbody>
          {segs.map((seg, i) => {
            if (seg.type === 'gap') {
              return <tr key={`gap${i}`} className="lb-gap"><td colSpan={cols}>{B.nextToYou}</td></tr>
            }
            const r = seg.row
            return (
              <FragmentRow key={r.key}>
                <tr className={r.isMe ? 'lb-me' : undefined} aria-current={r.isMe ? 'true' : undefined}>
                  {anyRank && <td className="lb-rank">{rankText(r)}</td>}
                  <th scope="row">
                    <span className="lb-avatar" aria-hidden="true">{r.avatar}</span>
                    <span className="lb-name">{r.nickname}</span>
                    {r.isMe && <span className="lb-you">{B.you}</span>}
                  </th>
                  <td className={`lb-num${steady ? '' : ' lb-main'}`}>{r.xp.toLocaleString('en-US')}</td>
                  {!focus && <td className={`lb-num${steady ? ' lb-main' : ''}`}>{daysText(r.activeDays)}</td>}
                  <td className="lb-act">
                    {!r.isMe && (
                      <button type="button" className="lb-report" aria-label={B.reportAria(r.nickname)} aria-expanded={reporting === r.key} onClick={() => setReporting(reporting === r.key ? null : r.key)}>
                        <span aria-hidden="true">⚑</span>
                      </button>
                    )}
                  </td>
                </tr>
                {reporting === r.key && (
                  <tr className="lb-confirm-row">
                    <td colSpan={cols}>
                      <Confirm
                        text={B.reportConfirm(r.nickname)}
                        yes={B.reportYes} busy={s.busy} onYes={() => doReport(r)} onNo={() => setReporting(null)}
                      />
                    </td>
                  </tr>
                )}
              </FragmentRow>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** tbody children must be rows; a keyed wrapper for two sibling rows. */
function FragmentRow({ children }: { children: ReactNode }) { return <>{children}</> }

function BoardScreen({ s, me, now, say, openSettings }: { s: BoardState; me: BoardMe; now: number; say: (m: string) => void; openSettings: () => void }) {
  const group = me.groups.find((g) => g.id === s.sel.group) ?? me.groups[0]!
  const board = s.board
  const offline = s.stale || (s.error === 'network' && !!board)
  const refresh = async () => {
    // Always a real fetch (not throttled, not from the HTTP cache). The result is announced in the aria-live notice.
    say(B.updating)
    await refreshBoard({ force: true })
    const st = getBoardState()
    say(st.error === 'network' ? B.offlineRefresh : st.error ? failureCopy(st.error) : B.updated)
  }
  const setView = (view: BoardView) => select({ view })
  const hasFocus = focusOn(group)
  // A group whose focus was switched off (or a group without one) never leaves the learner on the Focus view.
  const wantsFocus = s.sel.view === 'focus'
  useEffect(() => { if (wantsFocus && !hasFocus && s.ready) select({ view: 'xp' }) }, [wantsFocus, hasFocus, s.ready, group.id])
  // The week is always the current one for now (the week picker is switched off; the server still supports `week`).
  useEffect(() => { if (s.sel.week !== null) select({ week: null }) }, [s.sel.week])

  return (
    <>
      <div className="lb-top">
        <h2 id="lb-step-h" tabIndex={-1}>{me.groups.length === 1 ? group.name : B.yourGroups}</h2>
        <button type="button" className="secondary lb-gear" onClick={openSettings}>{B.friendsSettings}</button>
      </div>
      {me.groups.length > 1 && (
        <label className="lb-field lb-select">
          <span>{ADMIN.groupLabel}</span>
          <select value={group.id} onChange={(e) => select({ group: e.target.value })}>
            {me.groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.memberCount})</option>)}
          </select>
        </label>
      )}
      <p className="note lb-members">{membersLine(board && board.group.id === group.id && board.rows.length > 0 ? board.rows.length : group.memberCount)}</p>

      <div className="lb-controls">
        <div className="lb-seg" role="group" aria-label={B.rankBy}>
          <button type="button" aria-pressed={s.sel.view === 'xp'} onClick={() => setView('xp')}>{B.viewXp}</button>
          <button type="button" aria-pressed={s.sel.view === 'steady'} onClick={() => setView('steady')}>{B.viewSteady}</button>
          {hasFocus && <button type="button" aria-pressed={s.sel.view === 'focus'} onClick={() => setView('focus')}>{B.viewFocus}</button>}
        </div>
      </div>
      {s.sel.view === 'focus' && hasFocus && <p className="note small">{FOCUS_EXPLAINER}</p>}

      {board ? (
        board.rows.length > 0
          ? <BoardTable s={s} group={group} now={now} say={say} />
          : <p className="lb-empty">{B.emptyBoard}</p>
      ) : s.loading ? (
        <p className="note">{B.loadingBoard}</p>
      ) : (
        <p className="lb-empty">{s.error ? failureCopy(s.error) : B.noBoard}</p>
      )}

      <div className="lb-foot">
        <p className="note lb-asof" data-offline={offline || undefined}>
          {offline && B.offline}
          {board ? asOfText(board.generatedAt, now, offline) : ''}
        </p>
        <button type="button" className="secondary" disabled={s.loading} onClick={refresh}>{s.loading ? B.updating : B.refresh}</button>
      </div>
      {s.error && board && s.error !== 'network' && <Problem>{failureCopy(s.error)}</Problem>}
      <p className="note small lb-honest">{B.honest}</p>
    </>
  )
}

// ---- settings -----------------------------------------------------------------------------------

/** The groups the person can manage (the super admin: all of them), loaded when `enabled` and again whenever `refreshKey` changes. */
function useManagedGroups(enabled: boolean, refreshKey: string) {
  const [groups, setGroups] = useState<ManagedGroup[] | null>(null)
  const [err, setErr] = useState('')
  const reload = useCallback(async () => {
    const res = await listManagedGroups()
    if (res.ok) { setGroups(res.data); setErr('') } else setErr(failureCopy(res.kind))
  }, [])
  useEffect(() => {
    if (!enabled) return
    let live = true
    void listManagedGroups().then((res) => {
      if (!live) return
      if (res.ok) { setGroups(res.data); setErr('') } else setErr(failureCopy(res.kind))
    })
    return () => { live = false }
  }, [enabled, refreshKey])
  return { groups, err, reload }
}

/**
 * The way into the admin pages from the Friends tab, in one compact row: a tile for Admin tools (group admins, owners, the
 * super admin) and, beside it, one for Super admin tools (the owner only); a single tile spans the row. Each opens its own
 * page. The longer summaries are kept for screen readers (aria-describedby), not shown. Creating a group is on Admin tools.
 */
function AdminEntry({ me, onAdmin, onSuper }: { me: BoardMe; onAdmin: () => void; onSuper: () => void }) {
  const both = me.role === 'super'
  return (
    <section className="lb-card lb-manage" aria-label={B.adminTools}>
      <ul className="lb-tiles" data-count={both ? 2 : 1}>
        <ToolTile rowId="admin-tools" title={ADMIN.tools} sub={ADMIN.toolsSub} icon="tools" onOpen={onAdmin} />
        {both && <ToolTile rowId="super-tools" title={SUPER.tools} sub={SUPER.toolsSub} icon="super" onOpen={onSuper} />}
      </ul>
    </section>
  )
}

const TILE_ICON = {
  // a wrench
  tools: <path d="M14.7 6.3a4 4 0 0 0-5.4 5.1L4 16.7 7.3 20l5.3-5.3a4 4 0 0 0 5.1-5.4l-2.5 2.5-2.6-.6-.6-2.6z" />,
  // a shield with a star
  super: <><path d="M12 3l7 3v5c0 4.4-3 8.3-7 10-4-1.7-7-5.6-7-10V6z" /><path d="M12 8.5l1.1 2.3 2.4.3-1.8 1.6.5 2.4-2.2-1.2-2.2 1.2.5-2.4-1.8-1.6 2.4-.3z" /></>,
}

/** One tile of the admin row: icon and title; `sub` is its description for assistive technology. */
function ToolTile({ rowId, title, sub, icon, onOpen }: { rowId: string; title: string; sub: string; icon: keyof typeof TILE_ICON; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="lb-tile" data-admin-row={rowId} aria-describedby={`lb-row-sum-${rowId}`} onClick={onOpen}>
        <svg className="lb-tile-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round">{TILE_ICON[icon]}</svg>
        <span className="lb-tile-title">{title}</span>
      </button>
      <span className="visually-hidden" id={`lb-row-sum-${rowId}`}>{sub}</span>
    </li>
  )
}

function Settings({ s, me, say, onBack, onAdd }: {
  s: BoardState; me: BoardMe; say: (m: string) => void; onBack: () => void; onAdd: () => void
}) {
  const [draft, setDraft] = useState(() => draftOf(me))
  const [leaving, setLeaving] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [err, setErr] = useState('')
  const p = me.profile
  const save = async () => {
    const res = await saveProfile(patchFrom(me, draft))
    if (res.ok) { say(B.saved); setErr('') } else setErr(failureCopy(res.kind))
  }
  const leave = async (g: BoardGroup) => {
    const res = await leaveGroup(g.id)
    setLeaving(null)
    if (res.ok) { say(B.left(g.name)); onBack() } else setErr(failureCopy(res.kind))
  }
  const wipe = async () => {
    const res = await deleteMyData()
    setDeleting(false)
    if (res.ok) { say(B.deleted); onBack() } else setErr(failureCopy(res.kind))
  }
  const unchanged = draft.avatar === p.avatar && cleanName(draft.nickname) === (p.customNickname ? p.nickname : '')
  return (
    <div className="lb-settings">
      <div className="lb-top">
        <h2 id="lb-step-h" tabIndex={-1}>{B.friendsSettings}</h2>
        <button type="button" className="secondary lb-gear" onClick={onBack}>{B.backToBoard}</button>
      </div>
      <Problem>{err}</Problem>

      <div className="lb-card">
        <h3>{B.nickAndEmoji}</h3>
        <ProfileFields me={me} draft={draft} onChange={setDraft} idPrefix="set" />
        <div className="buttons"><button type="button" className="primary" disabled={s.busy || unchanged || draftInvalid(me, draft)} onClick={save}>{B.save}</button></div>
      </div>

      <div className="lb-card">
        <h3>{B.yourGroups}</h3>
        {me.groups.map((g) => (
          <div key={g.id} className="lb-group">
            <p><strong>{g.name}</strong> <span className="lb-tag">{roleLabel(g.role)}</span></p>
            <div className="buttons">
              <button type="button" className="secondary" onClick={() => setLeaving(g.id)} aria-label={B.leaveAria(g.name)}>{B.leave}</button>
            </div>
            {leaving === g.id && <Confirm text={B.leaveConfirm(g.name)} yes={B.leave} danger busy={s.busy} onYes={() => leave(g)} onNo={() => setLeaving(null)} />}
          </div>
        ))}
        {canAddGroup(me) && <div className="buttons"><button type="button" className="secondary" onClick={onAdd}>{me.canCreateGroups ? B.joinOrCreate : B.joinAnother}</button></div>}
      </div>

      <div className="lb-card">
        <h3>{B.deleteData}</h3>
        <p>{B.deleteLead}</p>
        {deleting
          ? <Confirm text={B.deleteConfirm} yes={B.deleteData} danger busy={s.busy} onYes={wipe} onNo={() => setDeleting(false)} />
          : <div className="buttons"><button type="button" className="danger" onClick={() => setDeleting(true)}>{B.deleteData}</button></div>}
      </div>
    </div>
  )
}

// ---- screen -------------------------------------------------------------------------------------

/** The clock for "x minutes ago" labels: ticks locally every 30 s, never touches the network. */
function useNow(version: unknown): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  // Also re-read the clock whenever the board changes (a refresh, going offline).
  useEffect(() => {
    const t = setTimeout(() => setNow(Date.now()), 0)
    return () => clearTimeout(t)
  }, [version])
  return now
}

type Mode = 'main' | 'settings' | 'add'

/** `onGuided` is accepted for the app shell but unused here: the weekly-lessons card now lives on Home. */
export function Leaderboard(props: { onGuided?: (book: number, lesson: number) => void; onOpenTeachers?: () => void; navToken?: unknown } = {}) {
  const s = useLeaderboard()
  const [mode, setMode] = useState<Mode>('main')
  const [notice, setNotice] = useState('')
  const [shown, setShown] = useState<{ code: string; title: string; groupId?: string } | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [sharedIds, setSharedIds] = useState<string[]>(() => readShared())
  // Admin tools / Super admin tools are pages with their own history entries (like Settings): Back goes up one level.
  const [route, setRoute] = useState<FriendsRoute>(null)
  useDepthHistory(routeDepth(route), (level) => setRoute((r) => routeAtLevel(r, level)))
  // Tapping the Friends tab again (or anything else that sets the app view) returns to the board.
  const navToken = props.navToken
  useEffect(() => { setRoute(null) }, [navToken])

  // Fetch when the tab opens and when the app comes back to the foreground. Opening refetches data older than ~10 s; Home's background use keeps the one-minute throttle.
  useEffect(() => {
    void refreshBoard({ minGap: OPEN_REFRESH_MS })
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshBoard({ minGap: OPEN_REFRESH_MS }) }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible) }
  }, [])

  const me = s.me
  const screen = screenFor(me, s.ready)
  const effective = shown ? 'code' : route ? route.kind : mode === 'main' ? screen : mode
  // After a step change (turned on, joined, created, opened settings) move focus to that step's heading.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    if (effective !== 'code') focusSoon(document.getElementById('lb-step-h'))
  }, [effective])

  // Group admins, owners and the super admin always get the group tools, even before they have joined anything.
  const showTools = !!me && (mode === 'main' || !!route) && !shown && canAdmin(me)
  const joinedKey = (me?.groups ?? []).map((g) => `${g.id}:${g.role}`).join(',')
  const managed = useManagedGroups(showTools, joinedKey)

  const say = (m: string) => setNotice(m)
  const now = useNow(`${s.boardAt}|${s.error}|${s.loading}`)
  const onCreated = (code: string, name: string, id: string) => { void managed.reload(); setPicked(id); setRoute(null); setShown({ code, title: B.ready(name), groupId: id }); setMode('main') }
  const markSharedFor = (groupId: string) => setSharedIds(markShared(groupId))
  const onShared = () => { if (shown?.groupId) markSharedFor(shown.groupId) }
  const openAdmin = (groupId: string | null, sub: AdminSub | null) => { if (groupId) setPicked(groupId); setNotice(''); setRoute({ kind: 'admin', sub }) }
  const openSettings = () => { setNotice(''); setMode('settings') }
  const onTeacherApproved = useCallback(() => { void refreshBoard({ force: true }) }, [])

  let body: ReactNode
  if (shown) {
    body = <CodePanel title={shown.title} code={shown.code} onShared={onShared} onDone={() => { setShown(null); setNotice(B.doneNotice); setMode('main') }} />
  } else if (!me) {
    body = screen === 'loading'
      ? <p className="note">{B.loadingFriends}</p>
      : <div className="lb-card"><Problem>{failureCopy(s.error ?? 'other')}</Problem><div className="buttons"><button type="button" className="secondary" onClick={() => void refreshBoard({ force: true })}>{B.tryAgain}</button></div></div>
  } else if (route?.kind === 'admin') {
    body = (
      <AdminTools
        s={s} me={me} say={say} groups={managed.groups} groupsErr={managed.err} reload={() => void managed.reload()} picked={picked} setPicked={setPicked}
        sub={route.sub} sharedIds={sharedIds} onOpen={(sub) => setRoute({ kind: 'admin', sub })} onBack={() => setRoute(routeUp(route))} onShared={markSharedFor}
        createSlot={me.canCreateGroups && (managed.groups?.length ?? 0) >= 0 && managed.groups !== null ? <CreateForm s={s} onCreated={onCreated} /> : null}
      />
    )
  } else if (route?.kind === 'super') {
    body = <SuperAdminTools sub={route.sub} say={say} onOpen={(sub) => setRoute({ kind: 'super', sub })} onBack={() => setRoute(routeUp(route))} />
  } else if (mode === 'settings') {
    body = <Settings s={s} me={me} say={say} onBack={() => setMode('main')} onAdd={() => { setNotice(''); setMode('add') }} />
  } else if (mode === 'add') {
    body = <GroupsEntry s={s} me={me} say={(m) => { say(m); setMode('main') }} onCreated={onCreated} onBack={() => setMode('settings')} />
  } else if (screen === 'groups') {
    body = <GroupsEntry s={s} me={me} say={say} onCreated={onCreated} />
  } else {
    body = <BoardScreen s={s} me={me} now={now} say={say} openSettings={openSettings} />
  }
  const manage = me && showTools && !route && mode === 'main'
    ? <AdminEntry me={me} onAdmin={() => openAdmin(null, null)} onSuper={() => { setNotice(''); setRoute({ kind: 'super', sub: null }) }} />
    : null
  // The Super admin entry also shows to the owner when they are not a group admin at all.
  const ownerOnly = me && me.role === 'super' && !route && mode === 'main' && !shown && !showTools

  return (
    <section className="lb" aria-label={B.friends} data-screen={effective}>
      <p className="note lb-notice" role="status" aria-live="polite">{notice}</p>
      {!shown && !route && <InviteCard s={s} say={say} />}
      {body}
      {manage}
      {ownerOnly}
      {me && mode === 'main' && !shown && !route && <TeacherAccessCard canCreateGroups={me.canCreateGroups} onApproved={onTeacherApproved} onOpenInfo={props.onOpenTeachers} />}
    </section>
  )
}
