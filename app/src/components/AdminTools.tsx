import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  clearMemberReport, listMembers, removeGroupMember, renameGroupMember, revealInviteCode, rotateGroupCode, setGroupMemberRole,
  type BoardGroup, type BoardMe, type BoardState, type ManagedGroup, type Member,
} from '../lib/leaderboard'
import { ADMIN, TEACHER } from '../lib/labels'
import { FocusAdmin } from './Focus'
import { Confirm, CodePanel, Problem, focusSoon } from './lbParts'
import { NicknameField } from './NicknameField'
import { checklistState, hasOtherMembers, markHidden, readHidden, showChecklist } from './teacherModel'
import {
  cleanName, failureCopy, memberActions, nicknameProblem, pickManaged, placesLine, roleLabel,
  type AdminSub, type MemberAction,
} from './leaderboardModel'
import './settings.css'
import './leaderboard.css'

const SUB_TITLE: Record<AdminSub, string> = { members: ADMIN.members, lessons: ADMIN.weekly, invite: ADMIN.invite }

/** A page with a Back button, a focused heading and Escape-to-go-back, like a Settings page. */
export function PageShell({ title, back, onBack, id, children }: { title: string; back: string; onBack: () => void; id: string; children: ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => { window.scrollTo(0, 0); head.current?.focus({ preventScroll: true }) }, [])
  // Escape goes back, unless it belongs to something inside the page (an open confirmation, a form field, a dropdown).
  // Listened for on the document: after a confirmation closes, keyboard focus is on the page itself, not inside this section.
  const backRef = useRef(onBack)
  useEffect(() => { backRef.current = onBack })
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const t = e.target as HTMLElement | null
      if (t?.closest?.('[role="dialog"], select, input:not([type="checkbox"]):not([type="radio"]), textarea')) return
      backRef.current()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
  return (
    <section className="settings settings-page panel lb-page" aria-labelledby={id} data-page={id}>
      <button type="button" className="secondary settings-back" aria-label={back} onClick={onBack}><span aria-hidden="true">‹ </span>{back}</button>
      <h2 id={id} tabIndex={-1} ref={head}>{title}</h2>
      {children}
    </section>
  )
}

/** A settings-style row that opens a page. */
export function PageRow({ title, sub, onOpen, rowId }: { title: string; sub: string; onOpen: () => void; rowId: string }) {
  return (
    <li>
      <button type="button" className="settings-row" data-admin-row={rowId} aria-describedby={`lb-row-sum-${rowId}`} onClick={onOpen}>
        <span className="settings-row-text">
          <span className="settings-row-title">{title}</span>
          <span className="settings-row-sub" id={`lb-row-sum-${rowId}`}>{sub}</span>
        </span>
        <span className="settings-chev" aria-hidden="true">›</span>
      </button>
    </li>
  )
}

interface ToolsProps {
  s: BoardState
  me: BoardMe
  say: (m: string) => void
  groups: ManagedGroup[] | null
  groupsErr: string
  /** Re-reads the managed groups (member counts change). */
  reload: () => void
  picked: string | null
  setPicked: (id: string) => void
  sub: AdminSub | null
  onOpen: (sub: AdminSub) => void
  onBack: () => void
  /** The "Create a group" form, or null when the person may not create groups. */
  createSlot: ReactNode
  onShared: (groupId: string) => void
  /** Group ids whose invite link was shared or copied on this device (for the Getting started card). */
  sharedIds: string[]
}

/**
 * Admin tools as pages. The list page has the group picker (when there is more than one group) and one row per tool;
 * Members, Weekly lessons and Invite link and code each open their own page. Back from a tool returns to the list with
 * focus on the row it came from; Back from the list returns to Friends.
 */
export function AdminTools(p: ToolsProps) {
  const { s, me, say, groups, groupsErr, picked, setPicked, sub, onOpen, onBack } = p
  const cur = groups ? pickManaged(groups, picked) : null
  const lastRow = useRef<AdminSub | null>(null)
  const wasSub = useRef<AdminSub | null>(sub)
  // Back to the list: focus the row that was open (after the page's own focus on its heading has settled).
  useEffect(() => {
    if (sub) { lastRow.current = sub; wasSub.current = sub; return }
    if (!wasSub.current) return
    const id = wasSub.current
    wasSub.current = null
    const t = window.setTimeout(() => document.querySelector<HTMLElement>(`[data-admin-row="${id}"]`)?.focus({ preventScroll: true }), 0)
    return () => window.clearTimeout(t)
  }, [sub])

  const asGroup: BoardGroup | null = cur && {
    id: cur.id, name: cur.name, role: cur.mine ? 'owner' : 'admin', memberCount: cur.memberCount, canManage: true, focus: { enabled: false, lessons: [] },
  }

  if (sub && asGroup) {
    return (
      <PageShell key={sub} id="lb-admin-sub-h" title={SUB_TITLE[sub]} back={ADMIN.backToTools} onBack={onBack}>
        <p className="note lb-admin-group">{ADMIN.groupLabel}: <strong>{asGroup.name}</strong></p>
        {sub === 'members' && <MembersPage key={asGroup.id} s={s} group={asGroup} memberCap={me.limits.memberCap} say={say} onChanged={p.reload} />}
        {sub === 'lessons' && <FocusAdmin key={asGroup.id} s={s} group={asGroup} say={say} bare />}
        {sub === 'invite' && <InvitePage key={asGroup.id} group={asGroup} say={say} onShared={() => p.onShared(asGroup.id)} />}
      </PageShell>
    )
  }

  return (
    <PageShell id="lb-admin-h" title={ADMIN.tools} back={ADMIN.backToFriends} onBack={onBack}>
      {me.role === 'super' && <p className="note">{ADMIN.superNote}</p>}
      <Problem>{groupsErr}</Problem>
      {groups === null && !groupsErr && <p className="note" role="status">{ADMIN.loadingGroups}</p>}
      {groups !== null && groups.length === 0 && <p className="note">{ADMIN.noGroups}{p.createSlot ? ' Create the first one below.' : ''}</p>}
      {groups !== null && groups.length > 1 && (
        <label className="lb-field lb-select">
          <span>{ADMIN.groupLabel}</span>
          <select value={cur?.id ?? ''} onChange={(e) => setPicked(e.target.value)}>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.memberCount})</option>)}
          </select>
        </label>
      )}
      <GettingStarted groups={groups} me={me} sharedIds={p.sharedIds} onStep={(g, sub) => { setPicked(g); onOpen(sub) }} />
      {asGroup && groups!.length === 1 && <p className="lb-admin-group"><strong>{asGroup.name}</strong></p>}
      {asGroup && (
        <ul className="settings-rows lb-admin-rows" aria-label={`Tools for ${asGroup.name}`}>
          <PageRow rowId="members" title={ADMIN.members} sub={placesLine(asGroup.memberCount, me.limits.memberCap)} onOpen={() => onOpen('members')} />
          <PageRow rowId="lessons" title={ADMIN.weekly} sub={ADMIN.weeklySub} onOpen={() => onOpen('lessons')} />
          <PageRow rowId="invite" title={ADMIN.invite} sub={ADMIN.inviteSub} onOpen={() => onOpen('invite')} />
        </ul>
      )}
      {p.createSlot}
    </PageShell>
  )
}

/**
 * The first-run checklist (create a group, share the link, choose the weekly lessons) as a small card at the top of Admin tools,
 * until all three steps are done or the person hides it. The ticks come from real data (the group exists, the link was
 * shared or someone joined, the weekly lessons are on), see teacherModel.ts.
 */
function GettingStarted({ groups, me, sharedIds, onStep }: { groups: ManagedGroup[] | null; me: BoardMe; sharedIds: string[]; onStep: (groupId: string, sub: AdminSub) => void }) {
  const [hidden, setHidden] = useState(() => readHidden())
  if (groups === null) return null
  const joined = new Map(me.groups.map((g) => [g.id, g]))
  const mine = groups.filter((g) => g.mine || joined.get(g.id)?.canManage)
  const first = mine[0] ?? null
  const state = checklistState({
    groupName: first?.name ?? null,
    shared: !!first && (sharedIds.includes(first.id) || hasOtherMembers(first.memberCount)),
    lessonsSet: mine.some((g) => (joined.get(g.id)?.focus.lessons.length ?? 0) > 0),
  })
  if (!showChecklist(state, hidden)) return null
  const hide = () => { markHidden(); setHidden(true); focusSoon(document.getElementById('lb-admin-h')) }
  return (
    <section className="lb-card lb-started" aria-labelledby="lb-started-h">
      <h3 id="lb-started-h">{ADMIN.gettingStarted}</h3>
      <p className="note lb-chk-progress" role="status" aria-live="polite">{state.progress}.</p>
      <ol className="lb-chk" aria-label="Set-up steps">
        {state.steps.map((step, n) => (
          <li key={step.id} className={`lb-chk-item${step.done ? ' lb-chk-done' : ''}${step.current ? ' lb-chk-now' : ''}`} aria-current={step.current ? 'step' : undefined}>
            <span className="lb-chk-n" aria-hidden="true">{step.done ? '✓' : n + 1}</span>
            <div className="lb-chk-body">
              <h4>{step.title}</h4>
              <p className="note small">{step.id === 'create' && !step.done ? ADMIN.startedCreate : step.status}</p>
              {step.id === 'share' && first && <div className="buttons"><button type="button" className={step.current ? 'primary' : 'secondary'} onClick={() => onStep(first.id, 'invite')}>{TEACHER.shareInvite}</button></div>}
              {step.id === 'lessons' && first && <div className="buttons"><button type="button" className="secondary" onClick={() => onStep(first.id, 'lessons')}>{TEACHER.chooseLessons}</button></div>}
            </div>
          </li>
        ))}
      </ol>
      <div className="buttons"><button type="button" className="lb-linkbtn" onClick={hide}>{ADMIN.hideStarted}</button></div>
    </section>
  )
}

// ---- Members: loads as soon as the page opens ---------------------------------------------------------

function MembersPage({ s, group, memberCap, say, onChanged }: { s: BoardState; group: BoardGroup; memberCap: number; say: (m: string) => void; onChanged: () => void }) {
  const [members, setMembers] = useState<Member[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState('')
  const [err, setErr] = useState('')
  // One member row is expanded at a time; `removing` is the inline confirm for that row.
  const [open, setOpen] = useState<string | null>(null)
  const [removing, setRemoving] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [renameText, setRenameText] = useState('')
  const [renameErr, setRenameErr] = useState('')
  const renameRef = useRef<HTMLInputElement>(null)
  const canRename = !!s.me?.profile.customNamesAllowed
  const listRef = useRef<HTMLUListElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (open) focusSoon(panelRef.current?.querySelector<HTMLElement>('button') ?? null) }, [open])

  /** First load shows the loading state; later reloads (after an action) keep the list on screen. */
  const load = useCallback(async (first = false) => {
    if (first) { setLoading(true); setLoadErr('') }
    const res = await listMembers(group.id)
    if (res.ok) { setMembers(res.data); setLoadErr(''); setErr('') } else if (first || !members) setLoadErr(failureCopy(res.kind)); else setErr(failureCopy(res.kind))
    setLoading(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [group.id])
  useEffect(() => {
    let live = true
    void listMembers(group.id).then((res) => {
      if (!live) return
      if (res.ok) setMembers(res.data); else setLoadErr(failureCopy(res.kind))
      setLoading(false)
    })
    return () => { live = false }
  }, [group.id])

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
      if (res.ok) { say(`${m.nickname} was removed from the group.`); setOpen(null); await load(); onChanged(); focusSoon(listRef.current) } else setErr(failureCopy(res.kind))
      return
    }
    const res = action === 'clear-report' ? await clearMemberReport(group.id, m.key) : await setGroupMemberRole(group.id, m.key, action === 'make-admin' ? 'admin' : 'member')
    if (!res.ok) { setErr(failureCopy(res.kind)); return }
    say(action === 'clear-report' ? `Report cleared for ${m.nickname}.` : action === 'make-admin' ? `${m.nickname} is now an admin of ${group.name}.` : `${m.nickname} is no longer an admin of ${group.name}.`)
    await load()
    collapse(m)
  }
  const label = (a: MemberAction, m: Member) =>
    a === 'remove' ? 'Remove from group' : a === 'rename' ? 'Rename' : a === 'make-admin' ? 'Make admin' : a === 'remove-admin' ? 'Remove admin' : `Report cleared for ${m.nickname}`

  return (
    <div className="lb-owner lb-members-page">
      <p className="note">{placesLine(members?.length ?? group.memberCount, memberCap)}.</p>
      {/* One polite live region for the whole page: loading, loaded, failed. */}
      <p className="visually-hidden" role="status" aria-live="polite">
        {loading ? ADMIN.loadingMembers : loadErr ? ADMIN.membersFailed : members ? ADMIN.membersLoaded(members.length) : ''}
      </p>
      {loading && <p className="note" aria-hidden="true">{ADMIN.loadingMembers}</p>}
      {loadErr && !loading && (
        <div>
          <Problem>{loadErr}</Problem>
          <div className="buttons"><button type="button" className="secondary" onClick={() => void load(true)}>{ADMIN.retry}</button></div>
        </div>
      )}
      <Problem>{err}</Problem>
      {members && members.length === 0 && <p className="note">{ADMIN.noMembers}</p>}
      {members && members.length > 0 && (
        <ul className="lb-members-list" ref={listRef} tabIndex={-1} aria-label={`Members of ${group.name}`}>
          {members.map((m) => {
            const actions = memberActions(m, canRename)
            const tags = (
              <>
                <span aria-hidden="true">{m.avatar}</span> <strong>{m.nickname}</strong>
                {m.isMe && <span className="lb-you"> (You)</span>}
                {m.role !== 'member' && <span className="lb-tag">{roleLabel(m.role)}</span>}
                {m.reported && <span className="lb-tag">Reported</span>}
                {m.underReview && <span className="lb-tag">{ADMIN.underReview}</span>}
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

// ---- Invite link and code: the current link loads as soon as the page opens -----------------------------

function InvitePage({ group, say, onShared }: { group: BoardGroup; say: (m: string) => void; onShared: () => void }) {
  const [code, setCode] = useState<string | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'none' | 'error'>('loading')
  const [err, setErr] = useState('')
  const [rotate, setRotate] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setState('loading'); setErr('')
    const res = await revealInviteCode(group.id)
    if (!res.ok) { setErr(failureCopy(res.kind)); setState('error'); return }
    if (res.data.code) { setCode(res.data.code); setState('ready') } else setState('none')
  }, [group.id])
  useEffect(() => {
    let live = true
    void revealInviteCode(group.id).then((res) => {
      if (!live) return
      if (!res.ok) { setErr(failureCopy(res.kind)); setState('error'); return }
      if (res.data.code) { setCode(res.data.code); setState('ready') } else setState('none')
    })
    return () => { live = false }
  }, [group.id])
  const doRotate = async () => {
    setBusy(true)
    const res = await rotateGroupCode(group.id)
    setBusy(false)
    setRotate(false)
    if (res.ok) { setCode(res.data); setState('ready'); setErr(''); say(ADMIN.rotated) } else setErr(failureCopy(res.kind))
  }
  return (
    <div className="lb-owner lb-invite-page">
      <p className="visually-hidden" role="status" aria-live="polite">{state === 'loading' ? ADMIN.loadingInvite : ''}</p>
      {state === 'loading' && <p className="note" aria-hidden="true">{ADMIN.loadingInvite}</p>}
      {state === 'error' && <div><Problem>{err}</Problem><div className="buttons"><button type="button" className="secondary" onClick={() => void load()}>{ADMIN.retry}</button></div></div>}
      {state === 'none' && <p className="note" role="status">{ADMIN.noLink}</p>}
      {state === 'ready' && code && <CodePanel embedded title={`Invite link for ${group.name}`} code={code} onShared={onShared} />}
      {state !== 'error' && <Problem>{err}</Problem>}
      {state !== 'loading' && (
        <div className="buttons"><button type="button" className="secondary" onClick={() => setRotate(true)}>{ADMIN.rotateCode}</button></div>
      )}
      {rotate && <Confirm text="Make a new join code? The old code stops working. People already in the group stay in." yes="Make a new code" busy={busy} onYes={doRotate} onNo={() => setRotate(false)} />}
    </div>
  )
}
