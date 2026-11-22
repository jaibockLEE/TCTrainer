import { useEffect, useRef, useState } from 'react'
import { createAdminInvite, listAdminInvites, revokeAdminInvite, type AdminInvite, type InviteFailure } from '../lib/adminInvite'
import { ADMIN_INVITES as T } from '../lib/l10n/adminInvites'
import { dateLocale } from '../lib/l10n/friends'
import { Confirm, Problem } from './lbParts'
import './adminInvite.css'
import './leaderboard.css'

const failCopy = (k: InviteFailure): string =>
  k === 'network' ? T.failNetwork
    : k === 'forbidden' ? T.failForbidden
    : k === 'unauthorised' ? T.failSession
    : k === 'full' ? T.failFull
    : k === 'rate' ? T.failRate
    : k === 'used' ? T.failUsed
    : k === 'unavailable' ? T.failOff
    : T.failOther

const fmt = (ms: number): string => {
  try { return new Date(ms).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' }) } catch { return '' }
}

/**
 * Super admin tools > Admin invites (the owner only; the server enforces it). "Create invite link" shows the new link ONCE
 * (the server keeps only a hash), with Copy and Share. The list shows each invite's status, who used it, and Revoke.
 */
export function AdminInvitesPage({ say }: { say: (m: string) => void }) {
  const [list, setList] = useState<AdminInvite[] | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadErr, setLoadErr] = useState('')
  const [err, setErr] = useState('')
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setLoading(true)
    void listAdminInvites().then((res) => {
      if (!live) return
      if (res.ok) { setList(res.data); setLoadErr('') } else setLoadErr(failCopy(res.kind))
      setLoading(false)
    })
    return () => { live = false }
  }, [tick])

  const create = async () => {
    if (busy) return
    setBusy(true); setErr('')
    const res = await createAdminInvite()
    setBusy(false)
    if (!res.ok) { setErr(failCopy(res.kind)); return }
    setFresh(res.data.link)
    setTick((n) => n + 1)
  }
  const revoke = async (inv: AdminInvite) => {
    setBusy(true); setErr('')
    const res = await revokeAdminInvite(inv.id)
    setBusy(false); setRevoking(null)
    if (res.ok) say(T.revoked); else setErr(failCopy(res.kind))
    setTick((n) => n + 1)
  }

  return (
    <div className="ai-page">
      <p>{T.lead}</p>
      {fresh
        ? <FreshLink link={fresh} onDone={() => setFresh(null)} />
        : <div className="buttons"><button type="button" className="primary" disabled={busy} onClick={create}>{busy ? T.creating : T.create}</button></div>}
      <Problem>{err}</Problem>

      <h3>{T.listHeading}</h3>
      <p className="note" role="status" aria-live="polite">{loading && !list ? T.loading : loadErr ? T.failed : list && list.length === 0 ? T.none : ''}</p>
      {loadErr && !loading && (
        <div>
          <Problem>{loadErr}</Problem>
          <div className="buttons"><button type="button" className="secondary" onClick={() => setTick((n) => n + 1)}>{T.retry}</button></div>
        </div>
      )}
      {list && list.length > 0 && (
        <ul className="ai-list" aria-label={T.listHeading} aria-busy={loading}>
          {list.map((inv) => (
            <li key={inv.id} className="ai-item" data-invite={inv.id} data-status={inv.status}>
              <p><span className="ai-status" data-status={inv.status}>{T.status[inv.status]}</span></p>
              <p className="note small">{T.line(fmt(inv.created), fmt(inv.expires), inv.status === 'expired')}</p>
              {inv.status === 'used' && <p className="ai-who">{inv.usedBy ? T.usedBy(`${inv.usedBy.nickname} (${inv.usedBy.email})`) : T.usedDeleted}</p>}
              {inv.status === 'unused' && (revoking === inv.id
                ? <Confirm text={T.revokeConfirm} yes={T.revoke} danger busy={busy} onYes={() => void revoke(inv)} onNo={() => setRevoking(null)} />
                : <div className="buttons"><button type="button" className="secondary" aria-label={T.revokeAria(fmt(inv.created))} disabled={busy} onClick={() => setRevoking(inv.id)}>{T.revoke}</button></div>)}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** The new link, shown once: Copy (clipboard, else select it), Share where the device can, and the warning. */
function FreshLink({ link, onDone }: { link: string; onDone: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  const canShare = typeof navigator.share === 'function'
  useEffect(() => { input.current?.focus({ preventScroll: true }) }, [])
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); setMsg(T.copied); return } catch { /* the manual way below */ }
    const el = input.current
    if (el) {
      el.focus(); el.select()
      try { if (document.execCommand('copy')) { setMsg(T.copied); return } } catch { /* ignore */ }
    }
    setMsg(T.selectCopy)
  }
  const share = async () => {
    try { await navigator.share({ title: T.shareTitle, text: T.shareText, url: link }) } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return
      await copy()
    }
  }
  return (
    <div className="ai-fresh" role="group" aria-label={T.linkLabel}>
      <label className="lb-field">
        <span>{T.linkLabel}</span>
        <input ref={input} className="lb-code lb-link ai-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <p><strong>{T.once}</strong></p>
      <p className="note">{T.onlyNow}</p>
      <p className="visually-hidden" role="status" aria-live="polite">{msg}</p>
      {msg && <p className="note lb-copied" aria-hidden="true">{msg}</p>}
      <div className="buttons">
        <button type="button" className="primary" onClick={copy}>{T.copy}</button>
        {canShare && <button type="button" className="secondary" onClick={share}>{T.share}</button>}
        <button type="button" className="secondary" onClick={onDone}>{T.done}</button>
      </div>
    </div>
  )
}
