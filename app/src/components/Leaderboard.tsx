import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  clearMemberReport, createNewGroup, deleteMyData, joinWithCode, leaveGroup, getBoardState, listManagedGroups, listMembers, OPEN_REFRESH_MS, refreshBoard, removeGroupMember, reportNickname,
  renameGroupMember, revealInviteCode, rotateGroupCode, saveProfile, select, setGroupMemberRole, useLeaderboard,
  type BoardGroup, type BoardMe, type BoardRow, type BoardState, type BoardView, type ManagedGroup, type Member,
} from '../lib/leaderboard'
import {
  CODE_LENGTH, asOfText, canAddGroup, canAdmin, cleanName, codeComplete, daysText, failureCopy, joinAvatar, joinNickname, joinNotice, memberActions, membersLine, nameProblem, nicknameProblem,
  normaliseCode, pickManaged, rankText, roleLabel, screenFor, segmentRows, showCode, weekHeadline,
  type MemberAction,
} from './leaderboardModel'
import { FocusAdmin } from './Focus'
import { FOCUS_EXPLAINER, focusOn, lessonLabel } from './focusModel'
import { TEACHER, WEEKLY } from '../lib/labels'
import { checklistState, friendsViewFor, hasOtherMembers, markHidden, markShared, readHidden, readShared, showChecklist } from './teacherModel'
import { inviteLink } from '../lib/invite'
import { InviteCard } from './InviteCard'
import { TeacherAccessCard } from './TeacherAccessCard'
import { JoinIdentity } from './JoinIdentity'
import { NicknameField } from './NicknameField'
import './leaderboard.css'

function Problem({ children }: { children: string }) {
  if (!children) return null
  return <p className="lb-error" role="alert"><span aria-hidden="true">! </span>{children}</p>
}

/** Moves focus to an element on the next frame (after React has drawn the new screen). */
const focusSoon = (el: HTMLElement | null) => { setTimeout(() => el?.focus(), 0) }

// ---- shared pieces ------------------------------------------------------------------------------

/**
 * A group's join code (new group, rotated code, or revealed again) as an invite link to share, plus the plain code.
 * The link is built from where the app is served, so it follows the site to a new address.
 */
function CodePanel({ title, code, onDone, onShared }: { title: string; code: string; onDone: () => void; onShared?: () => void }) {
  const headRef = useRef<HTMLHeadingElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const linkRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  const link = inviteLink(window.location.origin, code)
  const canShare = typeof navigator.share === 'function'
  useEffect(() => { headRef.current?.focus() }, [])

  /** Clipboard first; else select the text and try the old way; else ask the person to copy the selected text. */
  const copyText = async (text: string, el: HTMLInputElement | null, done: string, isLink = false) => {
    try {
      await navigator.clipboard.writeText(text)
      setMsg(done)
      if (isLink) onShared?.()
      return
    } catch { /* fall through to the manual way */ }
    if (el) {
      el.focus(); el.select()
      try { if (document.execCommand('copy')) { setMsg(done); if (isLink) onShared?.(); return } } catch { /* ignore */ }
    }
    setMsg('Select the text above and copy it.')
  }
  const share = async () => {
    try {
      await navigator.share({ title: 'Join my TC Trainer group', text: 'Join my group on TC Trainer:', url: link })
      onShared?.()
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return // the person closed the share sheet
      await copyText(link, linkRef.current, 'Copied the invite link.', true)
    }
  }
  return (
    <div className="lb-code-panel" role="group" aria-labelledby="lb-code-h">
      <h2 id="lb-code-h" tabIndex={-1} ref={headRef}>{title}</h2>
      <p>Send this invite link to the people you want in your group. They tap it, sign in, and join with one tap.</p>
      <label className="lb-field">
        <span>Invite link</span>
        <input ref={linkRef} className="lb-code lb-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <p className="note"><strong>Anyone with this link can join. Rotate the code to turn it off.</strong></p>
      <label className="lb-field">
        <span>Join code</span>
        <input ref={codeRef} className="lb-code lb-code-shown" readOnly value={showCode(code)} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <p className="visually-hidden" role="status" aria-live="polite">{msg}</p>
      {msg && <p className="note lb-copied" aria-hidden="true">{msg}</p>}
      <div className="buttons">
        {canShare && <button type="button" className="primary" onClick={share}>Share invite link</button>}
        <button type="button" className={canShare ? 'secondary' : 'primary'} onClick={() => copyText(link, linkRef.current, 'Copied the invite link.', true)}>Copy invite link</button>
        <button type="button" className="secondary" onClick={() => copyText(code, codeRef.current, 'Copied the code.')}>Copy code</button>
        <button type="button" className="secondary" onClick={onDone}>Done</button>
      </div>
      <p className="note small">You can show this again later from the group's Admin tools.</p>
    </div>
  )
}

/** An inline "are you sure": the safe button is focused first. */
function Confirm({ text, yes, onYes, onNo, danger = false, busy = false }: { text: ReactNode; yes: string; onYes: () => void; onNo: () => void; danger?: boolean; busy?: boolean }) {
  const no = useRef<HTMLButtonElement>(null)
  useEffect(() => { no.current?.focus() }, [])
  return (
    <div className="lb-confirm" role="group" aria-label="Please confirm">
      <p>{text}</p>
      <div className="buttons">
        <button ref={no} type="button" className="secondary" onClick={onNo}>Cancel</button>
        <button type="button" className={danger ? 'danger' : 'primary'} disabled={busy} onClick={onYes}>{yes}</button>
      </div>
    </div>
  )
}

interface ProfileDraft { avatar: string; nickname: string }

function ProfileFields({ me, draft, onChange, idPrefix }: { me: BoardMe; draft: ProfileDraft; onChange: (d: ProfileDraft) => void; idPrefix: string }) {
  const p = me.profile
  const problem = p.customNamesAllowed && draft.nickname.trim() ? nameProblem(draft.nickname, 20) : ''
  return (
    <div className="lb-profile">
      <p>
        Your nickname: <strong>{cleanName(draft.nickname) && p.customNamesAllowed ? cleanName(draft.nickname) : p.defaultNickname}</strong>
        <span className="note small"> {p.customNamesAllowed ? '' : '(made up for you)'}</span>
      </p>
      {p.customNamesAllowed && (
        <label className="lb-field">
          <span>Your own nickname (optional)</span>
          <input
            value={draft.nickname} onChange={(e) => onChange({ ...draft, nickname: e.target.value })} maxLength={40} autoComplete="off"
            spellCheck={false} aria-invalid={!!problem} aria-describedby={`${idPrefix}-nick-help`}
          />
          <span id={`${idPrefix}-nick-help`} className="note small">{problem || 'Never use your real name. 2 to 20 letters or numbers. Leave it empty to keep the made-up one.'}</span>
        </label>
      )}
      <fieldset className="lb-emoji-set">
        <legend>Your emoji</legend>
        <div className="lb-emoji-grid" role="radiogroup" aria-label="Your emoji">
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
  const nick = draft ?? p?.nickname ?? ''
  const avatar = avDraft ?? p?.avatar ?? ''
  const problem = choose ? nicknameProblem(nick) : ''
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!codeComplete(code) || s.busy || problem) return
    setErr('')
    const sent = joinNickname(s.me, draft)
    const sentAv = joinAvatar(s.me, avDraft)
    const res = await joinWithCode(code, sent, sentAv)
    if (res.ok) { say(`You joined ${res.data.name}.`); setCode(''); setDraft(null); setAvDraft(null) }
    else if (res.kind === 'bad_request' && (sent || sentAv)) {
      setErr(sent ? 'That nickname cannot be used. Please try another one.' : 'That emoji cannot be used. Please pick another one.')
      if (sent) nickRef.current?.focus()
    }
    else setErr(failureCopy(res.kind))
  }
  return (
    <form className="lb-card lb-form" onSubmit={submit}>
      <h2 id={headId} tabIndex={headId ? -1 : undefined}>{TEACHER.joinWithCode}</h2>
      <label className="lb-field">
        <span>Group code ({CODE_LENGTH} characters)</span>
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
      <p id="lb-join-help" className="note small">Ask your teacher or group admin for the code. Capitals and spaces do not matter.</p>
      {p && <JoinIdentity id="lb-join" profile={p} nick={nick} avatar={avatar} nickRef={nickRef} onNick={(v) => { setDraft(v); setErr('') }} onAvatar={(a) => { setAvDraft(a); setErr('') }} />}
      <p className="lb-join-notice">{joinNotice((choose ? cleanName(nick) : '') || p?.nickname, avatar)}</p>
      <Problem>{err}</Problem>
      <div className="buttons">
        <button ref={btn} type="submit" className="primary" disabled={!codeComplete(code) || s.busy || !!problem}>{s.busy ? 'Joining...' : 'Join group'}</button>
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
    if (res.ok) { onCreated(res.data.code, res.data.group.name, res.data.group.id); setName('') } else setErr(res.kind === 'forbidden' ? 'Only group admins can create groups. Ask your teacher for a code and join with it.' : failureCopy(res.kind))
  }
  return (
    <form className={inline ? 'lb-form lb-form-inline' : 'lb-card lb-form'} onSubmit={submit}>
      {!inline && <h2>{TEACHER.createGroup}</h2>}
      <label className="lb-field">
        <span>Group name</span>
        <input value={name} onChange={(e) => { setName(e.target.value); setErr('') }} maxLength={60} autoComplete="off" aria-invalid={!!problem} aria-describedby="lb-create-help" />
      </label>
      <p id="lb-create-help" className="note small">{problem || "For example “Class 3B”. Up to 30 letters, numbers or spaces. Members see this name."}</p>
      <Problem>{err}</Problem>
      <div className="buttons">
        <button type="submit" className="primary" disabled={s.busy || !name.trim() || !!problem}>{s.busy ? 'Creating...' : 'Create group'}</button>
      </div>
    </form>
  )
}

function GroupsEntry({ s, me, say, onCreated, onBack }: { s: BoardState; me: BoardMe; say: (m: string) => void; onCreated: (code: string, name: string, id: string) => void; onBack?: () => void }) {
  return (
    <>
      <h2 id="lb-step-h" tabIndex={-1}>{onBack ? 'Add another group' : 'Find your group'}</h2>
      {!onBack && <p>{me.canCreateGroups ? 'Join a group with a code, or start one and share its code.' : 'Ask your teacher or group admin for a code, then join with it below.'}</p>}
      <JoinForm s={s} say={say} />
      {me.canCreateGroups && <CreateForm s={s} onCreated={onCreated} />}
      {onBack && <div className="buttons"><button type="button" className="secondary" onClick={onBack}>Back</button></div>}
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
    say(res.ok ? 'Thanks. The group owner can take a look at that nickname.' : failureCopy(res.kind))
  }
  const segs = segmentRows(board.rows)
  const caption = `${steady ? 'Days practiced' : focus ? 'Focus XP' : 'Weekly XP'} in ${group.name}, ${weekHeadline(board.week, now).toLowerCase()}`
  return (
    <div className="lb-table-wrap">
      <table className="lb-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {anyRank && <th scope="col" className="lb-rank">Rank</th>}
            <th scope="col">Learner</th>
            <th scope="col" className={`lb-num${steady ? '' : ' lb-main'}`}>XP</th>
            {!focus && <th scope="col" className={`lb-num${steady ? ' lb-main' : ''}`}>Days</th>}
            <th scope="col" className="lb-act"><span className="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {segs.map((seg, i) => {
            if (seg.type === 'gap') {
              return <tr key={`gap${i}`} className="lb-gap"><td colSpan={cols}>and the learners next to you</td></tr>
            }
            const r = seg.row
            return (
              <FragmentRow key={r.key}>
                <tr className={r.isMe ? 'lb-me' : undefined} aria-current={r.isMe ? 'true' : undefined}>
                  {anyRank && <td className="lb-rank">{rankText(r)}</td>}
                  <th scope="row">
                    <span className="lb-avatar" aria-hidden="true">{r.avatar}</span>
                    <span className="lb-name">{r.nickname}</span>
                    {r.isMe && <span className="lb-you"> (You)</span>}
                  </th>
                  <td className={`lb-num${steady ? '' : ' lb-main'}`}>{r.xp.toLocaleString('en-US')}</td>
                  {!focus && <td className={`lb-num${steady ? ' lb-main' : ''}`}>{daysText(r.activeDays)}</td>}
                  <td className="lb-act">
                    {!r.isMe && (
                      <button type="button" className="lb-report" aria-label={`Report the nickname ${r.nickname}`} aria-expanded={reporting === r.key} onClick={() => setReporting(reporting === r.key ? null : r.key)}>
                        <span aria-hidden="true">⚑</span>
                      </button>
                    )}
                  </td>
                </tr>
                {reporting === r.key && (
                  <tr className="lb-confirm-row">
                    <td colSpan={cols}>
                      <Confirm
                        text={`Report the nickname “${r.nickname}” to the group owner? They will see it was reported and can take a look.`}
                        yes="Report nickname" busy={s.busy} onYes={() => doReport(r)} onNo={() => setReporting(null)}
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

function BoardScreen({ s, me, now, say, openSettings, teacher = false }: { s: BoardState; me: BoardMe; now: number; say: (m: string) => void; openSettings: () => void; teacher?: boolean }) {
  const group = me.groups.find((g) => g.id === s.sel.group) ?? me.groups[0]!
  const board = s.board
  const offline = s.stale || (s.error === 'network' && !!board)
  const refresh = async () => {
    // Always a real fetch (not throttled, not from the HTTP cache). The result is announced in the aria-live notice.
    say('Updating...')
    await refreshBoard({ force: true })
    const st = getBoardState()
    say(st.error === 'network' ? 'Could not reach the server. Showing the last board saved on this device.' : st.error ? failureCopy(st.error) : 'Updated.')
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
        {teacher
          ? <h3 className="lb-board-h">{group.name} leaderboard</h3>
          : <h2 id="lb-step-h" tabIndex={-1}>{me.groups.length === 1 ? group.name : 'Your groups'}</h2>}
        <button type="button" className="secondary lb-gear" onClick={openSettings}>Friends settings</button>
      </div>
      {me.groups.length > 1 && (
        <label className="lb-field lb-select">
          <span>Group</span>
          <select value={group.id} onChange={(e) => select({ group: e.target.value })}>
            {me.groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.memberCount})</option>)}
          </select>
        </label>
      )}
      <p className="note lb-members">{membersLine(group.memberCount)}</p>

      <div className="lb-controls">
        <div className="lb-seg" role="group" aria-label="What to rank by">
          <button type="button" aria-pressed={s.sel.view === 'xp'} onClick={() => setView('xp')}>Weekly XP</button>
          <button type="button" aria-pressed={s.sel.view === 'steady'} onClick={() => setView('steady')}>Steady learners</button>
          {hasFocus && <button type="button" aria-pressed={s.sel.view === 'focus'} onClick={() => setView('focus')}>Focus</button>}
        </div>
      </div>
      {s.sel.view === 'focus' && hasFocus && <p className="note small">{FOCUS_EXPLAINER}</p>}

      {board ? (
        board.rows.length > 0
          ? <BoardTable s={s} group={group} now={now} say={say} />
          : <p className="lb-empty">Nobody is on this board yet.</p>
      ) : s.loading ? (
        <p className="note">Loading the board...</p>
      ) : (
        <p className="lb-empty">{s.error ? failureCopy(s.error) : 'No board to show yet.'}</p>
      )}

      <div className="lb-foot">
        <p className="note lb-asof" data-offline={offline || undefined}>
          {offline && 'Offline. Showing the last board saved on this device. '}
          {board ? asOfText(board.generatedAt, now, offline) : ''}
        </p>
        <button type="button" className="secondary" disabled={s.loading} onClick={refresh}>{s.loading ? 'Updating...' : 'Refresh'}</button>
      </div>
      {s.error && board && s.error !== 'network' && <Problem>{failureCopy(s.error)}</Problem>}
      <p className="note small lb-honest">Scores come from each learner's own practice record. This is for friendly company, not a contest.</p>
    </>
  )
}

// ---- settings -----------------------------------------------------------------------------------

function OwnerTools({ s, group, memberCap, onCode, say, onChanged }: { s: BoardState; group: BoardGroup; memberCap: number; onCode: (code: string, name: string, title?: string, groupId?: string) => void; say: (m: string) => void; onChanged?: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null)
  const [err, setErr] = useState('')
  const [rotate, setRotate] = useState(false)
  const [noLink, setNoLink] = useState(false)
  // One member row is expanded at a time; `removing` is the inline confirm for that row.
  const [open, setOpen] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  // The inline rename form for one row: its key, the text being typed and a problem the server reported.
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [renameErr, setRenameErr] = useState('')
  const renameRef = useRef<HTMLInputElement>(null)
  const canRename = !!s.me?.profile.customNamesAllowed
  const listRef = useRef<HTMLUListElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  // Opening a row moves focus to its first action.
  useEffect(() => { if (open) focusSoon(panelRef.current?.querySelector<HTMLElement>('button') ?? null) }, [open])
  const load = async () => {
    const res = await listMembers(group.id)
    if (res.ok) { setMembers(res.data); setErr('') } else setErr(failureCopy(res.kind))
  }
  const collapse = (m: Member) => { setOpen(null); setRemoving(null); setRenaming(null); focusSoon(document.getElementById(`lb-mrow-${m.key}`)) }
  const startRename = (m: Member) => { setRemoving(null); setRenameErr(''); setRenameText(m.nickname); setRenaming(m.key) }
  useEffect(() => { if (renaming) { renameRef.current?.focus(); renameRef.current?.select() } }, [renaming])
  const cancelRename = (m: Member) => { setRenaming(null); setRenameErr(''); focusSoon(document.getElementById(`lb-mact-rename-${m.key}`)) }
  const saveRename = async (m: Member) => {
    if (s.busy || nicknameProblem(renameText)) return
    setRenameErr('')
    const res = await renameGroupMember(group.id, m.key, cleanName(renameText))
    if (res.ok) {
      say(`${m.nickname} is now called ${res.data.nickname}.`)
      await load()
      collapse(m)
    } else {
      setRenameErr(res.kind === 'bad_request' ? 'That nickname cannot be used. Please try another one.' : failureCopy(res.kind))
      renameRef.current?.focus()
    }
  }
  const run = async (m: Member, action: MemberAction) => {
    if (action === 'remove') {
      const res = await removeGroupMember(group.id, m.key)
      setRemoving(null)
      if (res.ok) { say(`${m.nickname} was removed from the group.`); setOpen(null); await load(); onChanged?.(); focusSoon(listRef.current) } else setErr(failureCopy(res.kind))
      return
    }
    const res = action === 'clear-report' ? await clearMemberReport(group.id, m.key) : await setGroupMemberRole(group.id, m.key, action === 'make-admin' ? 'admin' : 'member')
    if (!res.ok) { setErr(failureCopy(res.kind)); return }
    say(action === 'clear-report' ? `Report cleared for ${m.nickname}.` : action === 'make-admin' ? `${m.nickname} is now an admin of ${group.name}.` : `${m.nickname} is no longer an admin of ${group.name}.`)
    await load()
    collapse(m)
  }
  const doRotate = async () => {
    const res = await rotateGroupCode(group.id)
    setRotate(false)
    if (res.ok) onCode(res.data, group.name, undefined, group.id); else setErr(failureCopy(res.kind))
  }
  const showInvite = async () => {
    const res = await revealInviteCode(group.id)
    if (!res.ok) { setErr(failureCopy(res.kind)); return }
    if (res.data.code) { setErr(''); setNoLink(false); onCode(res.data.code, group.name, `Invite link for ${group.name}`, group.id) } else setNoLink(true)
  }
  const label = (a: MemberAction, m: Member) =>
    a === 'remove' ? 'Remove from group' : a === 'rename' ? 'Rename' : a === 'make-admin' ? 'Make admin' : a === 'remove-admin' ? 'Remove admin' : `Report cleared for ${m.nickname}`
  return (
    <div className="lb-owner">
      <p className="note">{group.memberCount} of {memberCap} places used.</p>
      <Problem>{err}</Problem>
      {noLink && <p className="note" role="status">This group was made before invite links existed. Rotate the code once to get a link you can share.</p>}
      <div className="buttons">
        <button type="button" className="secondary" onClick={showInvite}>{TEACHER.shareInvite}</button>
        <button type="button" className="secondary" onClick={load}>{members ? 'Reload members' : 'Show members'}</button>
        <button type="button" className="secondary" onClick={() => setRotate(true)}>Rotate code</button>
      </div>
      <FocusAdmin s={s} group={group} say={say} />
      {rotate && <Confirm text="Make a new join code? The old code stops working. People already in the group stay in." yes="Make a new code" busy={s.busy} onYes={doRotate} onNo={() => setRotate(false)} />}
      {members && (
        <ul className="lb-members-list" ref={listRef} tabIndex={-1} aria-label={`Members of ${group.name}`}>
          {members.map((m) => {
            const actions = memberActions(m, canRename)
            const tags = (
              <>
                <span aria-hidden="true">{m.avatar}</span> <strong>{m.nickname}</strong>
                {m.isMe && <span className="lb-you"> (You)</span>}
                {m.role !== 'member' && <span className="lb-tag">{roleLabel(m.role)}</span>}
                {m.reported && <span className="lb-tag">Reported</span>}
              </>
            )
            if (actions.length === 0) return <li key={m.key}><div className="lb-m-name lb-m-static">{tags}</div></li>
            const isOpen = open === m.key
            return (
              <li key={m.key}>
                <button
                  type="button" id={`lb-mrow-${m.key}`} className="lb-m-row" aria-expanded={isOpen} aria-controls={`lb-mpanel-${m.key}`}
                  onClick={() => { setRemoving(null); setRenaming(null); setOpen(isOpen ? null : m.key) }}
                >
                  <span className="lb-m-name">{tags}</span>
                  <span className="lb-m-caret" aria-hidden="true">{isOpen ? '▴' : '▾'}</span>
                </button>
                {isOpen && (
                  <div className="lb-m-panel" id={`lb-mpanel-${m.key}`} role="group" aria-label={`Manage ${m.nickname}`} ref={panelRef}>
                    <div className="buttons">
                      {actions.map((a) => (
                        <button
                          key={a} type="button" id={`lb-mact-${a}-${m.key}`} className={a === 'remove' ? 'danger' : 'secondary'} disabled={s.busy}
                          aria-expanded={a === 'rename' ? renaming === m.key : undefined}
                          onClick={() => (a === 'remove' ? (setRenaming(null), setRemoving(m.key)) : a === 'rename' ? startRename(m) : void run(m, a))}
                        >{label(a, m)}</button>
                      ))}
                    </div>
                    {renaming === m.key && (
                      <form className="lb-rename" aria-label={`Rename ${m.nickname}`} onSubmit={(e) => { e.preventDefault(); void saveRename(m) }}>
                        <NicknameField
                          id={`lb-rename-${m.key}`} label="New nickname" emoji={m.avatar} value={renameText} inputRef={renameRef}
                          onChange={(v) => { setRenameText(v); setRenameErr('') }}
                          help="Everyone in their groups will see this. They can change it again themselves."
                        />
                        <Problem>{renameErr}</Problem>
                        <div className="buttons">
                          <button type="submit" className="primary" disabled={s.busy || !!nicknameProblem(renameText)}>Save</button>
                          <button type="button" className="secondary" onClick={() => cancelRename(m)}>Cancel</button>
                        </div>
                      </form>
                    )}
                    {removing === m.key && <Confirm text={`Remove ${m.nickname} from ${group.name}?`} yes="Remove" danger busy={s.busy} onYes={() => void run(m, 'remove')} onNo={() => setRemoving(null)} />}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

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
type Managed = ReturnType<typeof useManagedGroups>

/**
 * Admin tools on the Friends tab for every group the person administers (group admins, owners, the super admin for all).
 * One group is shown at a time, picked from a dropdown when there is more than one. Creating a group is only offered
 * to people with the global admin role. "Manage group" on a group card moves focus to this card's heading.
 */
function ManageGroups({ s, me, say, onCreated, onCode, showCreate, managed, picked, setPicked }: {
  s: BoardState; me: BoardMe; say: (m: string) => void; onCreated: (code: string, name: string, id: string) => void; onCode: (code: string, name: string, title?: string, groupId?: string) => void
  showCreate: boolean; managed: Managed; picked: string | null; setPicked: (id: string) => void
}) {
  const { groups, err, reload: load } = managed
  const cur = groups ? pickManaged(groups, picked) : null
  const asGroup: BoardGroup | null = cur && { id: cur.id, name: cur.name, role: cur.mine ? 'owner' : 'admin', memberCount: cur.memberCount, canManage: true, focus: { enabled: false, lessons: [] } }
  return (
    <section className="lb-card lb-manage" aria-labelledby="lb-manage-h">
      <h2 id="lb-manage-h" tabIndex={-1}>Admin tools</h2>
      {me.role === 'super' && <p className="note">You can see and manage every group, including ones you are not in.</p>}
      <Problem>{err}</Problem>
      {groups === null && !err && <p className="note">Loading groups...</p>}
      {groups !== null && groups.length === 0 && <p className="note">No groups yet.{showCreate ? ' Create the first one below.' : ''}</p>}
      {groups !== null && groups.length > 1 && (
        <label className="lb-field lb-select">
          <span>Group</span>
          <select value={cur?.id ?? ''} onChange={(e) => setPicked(e.target.value)}>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.memberCount})</option>)}
          </select>
        </label>
      )}
      {asGroup && groups!.length === 1 && <p><strong>{asGroup.name}</strong></p>}
      {asGroup && <OwnerTools key={asGroup.id} s={s} group={asGroup} memberCap={me.limits.memberCap} onCode={onCode} say={say} onChanged={load} />}
      {showCreate && <CreateForm s={s} onCreated={onCreated} />}
    </section>
  )
}

// ---- the teacher's "Your groups" view -----------------------------------------------------------------

/** Moves focus to an element and scrolls it into view (after React has drawn it). */
const goTo = (id: string) => setTimeout(() => {
  const el = document.getElementById(id)
  if (!el) return
  el.focus()
  el.scrollIntoView({ block: 'start' })
}, 60)

interface TeacherCard { id: string; name: string; memberCount: number; lessons: string[] }

/**
 * The Friends tab for someone who may create groups: a set-up checklist (until done or hidden), a card per group with
 * Share invite link and Manage group, the board, and joining with a code as a quiet extra. The admin tools stay below.
 */
function TeacherView({ s, me, now, say, managed, sharedIds, setPicked, onCreated, onCode, onJoin, openSettings }: {
  s: BoardState; me: BoardMe; now: number; say: (m: string) => void; managed: Managed; sharedIds: string[]; setPicked: (id: string) => void
  onCreated: (code: string, name: string, id: string) => void; onCode: (code: string, name: string, title?: string, groupId?: string) => void
  onJoin: () => void; openSettings: () => void
}) {
  const [hidden, setHidden] = useState(() => readHidden())
  const [err, setErr] = useState('')
  const [noLink, setNoLink] = useState(false)
  const headRef = useRef<HTMLHeadingElement>(null)
  const { groups } = managed
  // "Your" groups: the ones they own or administer as a member. The super admin also manages every other group, but those only appear in Admin tools.
  const joined = new Map(me.groups.map((g) => [g.id, g]))
  const cards: TeacherCard[] = (groups ?? []).filter((g) => g.mine || joined.get(g.id)?.canManage).map((g) => {
    const f = joined.get(g.id)?.focus
    return { id: g.id, name: g.name, memberCount: g.memberCount, lessons: f?.enabled ? f.lessons : [] }
  })
  const first = cards[0] ?? null
  const state = checklistState({
    groupName: first?.name ?? null,
    shared: !!first && (sharedIds.includes(first.id) || hasOtherMembers(first.memberCount)),
    lessonsSet: cards.some((c) => c.lessons.length > 0),
  })
  const checklist = groups !== null && showChecklist(state, hidden)

  const share = async (g: TeacherCard) => {
    const res = await revealInviteCode(g.id)
    if (!res.ok) { setErr(failureCopy(res.kind)); return }
    if (res.data.code) { setErr(''); setNoLink(false); onCode(res.data.code, g.name, `Invite link for ${g.name}`, g.id) } else setNoLink(true)
  }
  const manage = (g: TeacherCard) => { setPicked(g.id); goTo('lb-manage-h') }
  const chooseLessons = (g: TeacherCard) => { setPicked(g.id); goTo(`lb-weekly-h-${g.id}`) }
  const hide = () => { markHidden(); setHidden(true); focusSoon(headRef.current) }

  return (
    <>
      <h2 id="lb-step-h" tabIndex={-1} ref={headRef}>{TEACHER.heading}</h2>
      {groups === null && !managed.err && <p className="note">Loading your groups...</p>}
      {managed.err && <Problem>{managed.err}</Problem>}
      {checklist && (
        <>
          <p className="note lb-chk-progress" role="status" aria-live="polite">Teacher tools are on for you. {state.progress}.</p>
          <ol className="lb-chk" aria-label="Set-up steps">
            {state.steps.map((step, n) => (
              <li key={step.id} className={`lb-chk-item${step.done ? ' lb-chk-done' : ''}${step.current ? ' lb-chk-now' : ''}`} aria-current={step.current ? 'step' : undefined}>
                <span className="lb-chk-n" aria-hidden="true">{step.done ? '✓' : n + 1}</span>
                <div className="lb-chk-body">
                  <h3>{step.title}</h3>
                  <p className="note small">{step.status}</p>
                  {step.id === 'create' && !step.done && <CreateForm s={s} onCreated={onCreated} inline />}
                  {step.id === 'share' && first && <div className="buttons"><button type="button" className={step.current ? 'primary' : 'secondary'} onClick={() => void share(first)}>{TEACHER.shareInvite}</button></div>}
                  {step.id === 'lessons' && first && <div className="buttons"><button type="button" className="secondary" onClick={() => chooseLessons(first)}>{TEACHER.chooseLessons}</button></div>}
                </div>
              </li>
            ))}
          </ol>
          <div className="buttons"><button type="button" className="lb-linkbtn" onClick={hide}>{TEACHER.hideChecklist}</button></div>
        </>
      )}
      <Problem>{err}</Problem>
      {noLink && <p className="note" role="status">This group was made before invite links existed. Rotate the code once in Admin tools to get a link you can share.</p>}
      {cards.map((g) => (
        <section key={g.id} className="lb-card lb-group-card" aria-labelledby={`lb-gc-${g.id}`}>
          <h3 id={`lb-gc-${g.id}`}>{g.name}</h3>
          <p className="note lb-gc-line">{membersLine(g.memberCount)}</p>
          <div className="lb-gc-btns">
            <button type="button" className="primary" onClick={() => void share(g)}>{TEACHER.shareInvite}</button>
            <button type="button" className="secondary" onClick={() => manage(g)}>{TEACHER.manageGroup}</button>
          </div>
          <p className="note small lb-gc-lessons">{g.lessons.length > 0 ? `${WEEKLY.thisWeeksLessons}: ${g.lessons.map(lessonLabel).join(', ')}` : `${WEEKLY.thisWeeksLessons}: none chosen yet.`}</p>
        </section>
      ))}
      {me.groups.length > 0 && <BoardScreen s={s} me={me} now={now} say={say} openSettings={openSettings} teacher />}
      <div className="lb-card lb-join-more">
        <button type="button" className="lb-linkbtn" onClick={onJoin}>{cards.length === 0 ? TEACHER.joinDifferent : TEACHER.joinWithCode}</button>
      </div>
    </>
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
    if (res.ok) { say('Saved.'); setErr('') } else setErr(failureCopy(res.kind))
  }
  const leave = async (g: BoardGroup) => {
    const res = await leaveGroup(g.id)
    setLeaving(null)
    if (res.ok) { say(`You left ${g.name}.`); onBack() } else setErr(failureCopy(res.kind))
  }
  const wipe = async () => {
    const res = await deleteMyData()
    setDeleting(false)
    if (res.ok) { say('Your leaderboard data was deleted. Your progress and sync are unchanged.'); onBack() } else setErr(failureCopy(res.kind))
  }
  const unchanged = draft.avatar === p.avatar && cleanName(draft.nickname) === (p.customNickname ? p.nickname : '')
  return (
    <div className="lb-settings">
      <div className="lb-top">
        <h2 id="lb-step-h" tabIndex={-1}>Friends settings</h2>
        <button type="button" className="secondary lb-gear" onClick={onBack}>Back to board</button>
      </div>
      <Problem>{err}</Problem>

      <div className="lb-card">
        <h3>Nickname and emoji</h3>
        <ProfileFields me={me} draft={draft} onChange={setDraft} idPrefix="set" />
        <div className="buttons"><button type="button" className="primary" disabled={s.busy || unchanged || draftInvalid(me, draft)} onClick={save}>Save</button></div>
      </div>

      <div className="lb-card">
        <h3>Your groups</h3>
        {me.groups.map((g) => (
          <div key={g.id} className="lb-group">
            <p><strong>{g.name}</strong> <span className="lb-tag">{roleLabel(g.role)}</span></p>
            <div className="buttons">
              <button type="button" className="secondary" onClick={() => setLeaving(g.id)} aria-label={`Leave group, ${g.name}`}>Leave group</button>
            </div>
            {leaving === g.id && <Confirm text={`Leave ${g.name}? You can join again with a code. Your progress is not affected.`} yes="Leave group" danger busy={s.busy} onYes={() => leave(g)} onNo={() => setLeaving(null)} />}
          </div>
        ))}
        {canAddGroup(me) && <div className="buttons"><button type="button" className="secondary" onClick={onAdd}>{me.canCreateGroups ? 'Join or create another group' : 'Join another group'}</button></div>}
      </div>

      <div className="lb-card">
        <h3>Delete my leaderboard data</h3>
        <p>This removes your nickname, emoji and weekly scores and takes you out of every group. Your progress and sync are not affected.</p>
        {deleting
          ? <Confirm text="Delete my leaderboard data for good? You can join a group again later." yes="Delete my leaderboard data" danger busy={s.busy} onYes={wipe} onNo={() => setDeleting(false)} />
          : <div className="buttons"><button type="button" className="danger" onClick={() => setDeleting(true)}>Delete my leaderboard data</button></div>}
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

type Mode = 'main' | 'settings' | 'add' | 'join'

/** `onGuided` is accepted for the app shell but unused here: the weekly-lessons card now lives on Home. */
export function Leaderboard(props: { onGuided?: (book: number, lesson: number) => void; onOpenTeachers?: () => void } = {}) {
  const s = useLeaderboard()
  const [mode, setMode] = useState<Mode>('main')
  const [notice, setNotice] = useState('')
  const [shown, setShown] = useState<{ code: string; title: string; groupId?: string } | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [sharedIds, setSharedIds] = useState<string[]>(() => readShared())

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
  const teacher = friendsViewFor(me) === 'teacher'
  const effective = shown ? 'code' : mode === 'main' ? (teacher ? 'teacher' : screen) : mode
  // After a step change (turned on, joined, created, opened settings) move focus to that step's heading.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    if (effective !== 'code') focusSoon(document.getElementById('lb-step-h'))
  }, [effective])

  // Group admins, owners and the super admin always get the group tools, even before they have joined anything.
  const showTools = !!me && mode === 'main' && !shown && canAdmin(me)
  const joinedKey = (me?.groups ?? []).map((g) => `${g.id}:${g.role}`).join(',')
  const managed = useManagedGroups(showTools, joinedKey)

  const say = (m: string) => setNotice(m)
  const now = useNow(`${s.boardAt}|${s.error}|${s.loading}`)
  const onCreated = (code: string, name: string, id: string) => { void managed.reload(); setPicked(id); setShown({ code, title: `${name} is ready`, groupId: id }); setMode('main') }
  const onCode = (code: string, name: string, title?: string, groupId?: string) => setShown({ code, title: title ?? `New code for ${name}`, groupId })
  const onShared = () => { if (shown?.groupId) setSharedIds(markShared(shown.groupId)) }
  const openSettings = () => { setNotice(''); setMode('settings') }
  const onTeacherApproved = useCallback(() => { void refreshBoard({ force: true }) }, [])

  let body: ReactNode
  if (shown) {
    body = <CodePanel title={shown.title} code={shown.code} onShared={onShared} onDone={() => { setShown(null); setNotice('Done. You can show the invite link again from Admin tools.'); setMode('main') }} />
  } else if (!me) {
    body = screen === 'loading'
      ? <p className="note">Loading Friends...</p>
      : <div className="lb-card"><Problem>{failureCopy(s.error ?? 'other')}</Problem><div className="buttons"><button type="button" className="secondary" onClick={() => void refreshBoard({ force: true })}>Try again</button></div></div>
  } else if (mode === 'settings') {
    body = <Settings s={s} me={me} say={say} onBack={() => setMode('main')} onAdd={() => { setNotice(''); setMode('add') }} />
  } else if (mode === 'add') {
    body = <GroupsEntry s={s} me={me} say={(m) => { say(m); setMode('main') }} onCreated={onCreated} onBack={() => setMode('settings')} />
  } else if (mode === 'join') {
    body = (
      <>
        <JoinForm s={s} say={(m) => { say(m); setMode('main') }} headId="lb-step-h" />
        <div className="buttons"><button type="button" className="secondary" onClick={() => setMode('main')}>Back</button></div>
      </>
    )
  } else if (teacher) {
    body = <TeacherView s={s} me={me} now={now} say={say} managed={managed} sharedIds={sharedIds} setPicked={setPicked} onCreated={onCreated} onCode={onCode} onJoin={() => { setNotice(''); setMode('join') }} openSettings={openSettings} />
  } else if (screen === 'groups') {
    body = <GroupsEntry s={s} me={me} say={say} onCreated={onCreated} />
  } else {
    body = <BoardScreen s={s} me={me} now={now} say={say} openSettings={openSettings} />
  }
  // In the teacher view the tools appear once there is a group (before that, creating one is step 1 of the checklist).
  const ownsAny = (managed.groups ?? []).some((g) => g.mine || me?.groups.some((x) => x.id === g.id && x.canManage))
  const manage = me && showTools && (!teacher || (managed.groups?.length ?? 0) > 0 || !!managed.err)
    ? <ManageGroups s={s} me={me} say={say} onCreated={onCreated} onCode={onCode} showCreate={me.canCreateGroups && (teacher ? ownsAny : screen !== 'groups')} managed={managed} picked={picked} setPicked={setPicked} />
    : null

  return (
    <section className="lb" aria-label="Friends" data-screen={effective}>
      <p className="note lb-notice" role="status" aria-live="polite">{notice}</p>
      {!shown && <InviteCard s={s} say={say} />}
      {body}
      {manage}
      {me && mode === 'main' && !shown && <TeacherAccessCard canCreateGroups={me.canCreateGroups} onApproved={onTeacherApproved} onOpenInfo={props.onOpenTeachers} />}
    </section>
  )
}
