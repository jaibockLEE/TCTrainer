import { useEffect, useRef, useState, type ReactNode } from 'react'
import { inviteLink } from '../lib/invite'
import { qrMatrix, qrPath, qrPng, qrSize, type QrMatrix } from '../lib/qr'
import { showCode } from './leaderboardModel'
import { CODE as C } from '../lib/l10n/friends'
import './leaderboard.css'

export function Problem({ children }: { children: string }) {
  if (!children) return null
  return <p className="lb-error" role="alert"><span aria-hidden="true">! </span>{children}</p>
}

/** Moves focus to an element on the next frame (after React has drawn the new screen). */
export const focusSoon = (el: HTMLElement | null) => { setTimeout(() => el?.focus(), 0) }

// ---- shared pieces ------------------------------------------------------------------------------

/**
 * A group's join code (new group, rotated code, or revealed again) as an invite link to share, plus the plain code.
 * The link is built from where the app is served, so it follows the site to a new address.
 */
/** `embedded`: shown inside a page that has its own heading and Back button (no heading, no Done button). */
export function CodePanel({ title, code, onDone, onShared, embedded = false }: { title: string; code: string; onDone?: () => void; onShared?: () => void; embedded?: boolean }) {
  const headRef = useRef<HTMLHeadingElement>(null)
  const codeRef = useRef<HTMLInputElement>(null)
  const linkRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  const link = inviteLink(window.location.origin, code)
  const canShare = typeof navigator.share === 'function'
  const [qrOpen, setQrOpen] = useState(false)
  useEffect(() => { if (!embedded) headRef.current?.focus() }, [embedded])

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
    setMsg(C.selectCopy)
  }
  const share = async () => {
    try {
      await navigator.share({ title: C.shareTitle, text: C.shareText, url: link })
      onShared?.()
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return // the person closed the share sheet
      await copyText(link, linkRef.current, C.copiedLink, true)
    }
  }
  return (
    <div className="lb-code-panel" role="group" aria-labelledby={embedded ? undefined : 'lb-code-h'} aria-label={embedded ? title : undefined}>
      {!embedded && <h2 id="lb-code-h" tabIndex={-1} ref={headRef}>{title}</h2>}
      <p>{C.lead}</p>
      <label className="lb-field">
        <span>{C.link}</span>
        <input ref={linkRef} className="lb-code lb-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <p className="note"><strong>{C.anyone}</strong></p>
      <label className="lb-field">
        <span>{C.code}</span>
        <input ref={codeRef} className="lb-code lb-code-shown" readOnly value={showCode(code)} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <p className="visually-hidden" role="status" aria-live="polite">{msg}</p>
      {msg && <p className="note lb-copied" aria-hidden="true">{msg}</p>}
      <div className="buttons">
        {canShare && <button type="button" className="primary" onClick={share}>{C.share}</button>}
        <button type="button" className={canShare ? 'secondary' : 'primary'} onClick={() => copyText(link, linkRef.current, C.copiedLink, true)}>{C.copyLink}</button>
        <button type="button" className="secondary" onClick={() => copyText(code, codeRef.current, C.copiedCode)}>{C.copyCode}</button>
        <button type="button" className="secondary" aria-expanded={qrOpen} aria-controls="lb-qr" data-qr-toggle onClick={() => setQrOpen((o) => !o)}>{qrOpen ? C.hideQr : C.showQr}</button>
        {!embedded && <button type="button" className="secondary" onClick={onDone}>{C.done}</button>}
      </div>
      {qrOpen && <InviteQr link={link} code={code} />}
      {!embedded && <p className="note small">{C.later}</p>}
    </div>
  )
}

/**
 * The invite link as a QR code, for people in the room: they point their phone camera at it and the invite opens. Always
 * dark on white with a quiet zone (scans in dark mode too). "Save QR code picture" downloads a PNG to print or put on a slide.
 */
function InviteQr({ link, code }: { link: string; code: string }) {
  const [m, setM] = useState<QrMatrix | null | 'failed'>(null)
  useEffect(() => {
    let live = true
    qrMatrix(link).then((x) => { if (live) setM(x) }, () => { if (live) setM('failed') })
    return () => { live = false }
  }, [link])
  const save = async () => {
    if (!m || m === 'failed') return
    const blob = await qrPng(m)
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `tc-trainer-invite-${code}.png`
    document.body.append(a); a.click(); a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <div id="lb-qr" className="lb-qr">
      {m === null && <p className="note" role="status">{C.qrMaking}</p>}
      {m === 'failed' && <p className="note" role="status">{C.qrFailed}</p>}
      {m && m !== 'failed' && (
        <>
          <svg className="lb-qr-img" viewBox={`0 0 ${qrSize(m)} ${qrSize(m)}`} role="img" aria-label={C.qrAria} shapeRendering="crispEdges" data-modules={m.length}>
            <rect width="100%" height="100%" fill="#fff" />
            <path d={qrPath(m)} fill="#000" />
          </svg>
          <p className="note">{C.qrHow}</p>
          <div className="buttons"><button type="button" className="secondary" onClick={save}>{C.qrSave}</button></div>
        </>
      )}
    </div>
  )
}

/** An inline "are you sure": the safe button is focused first. */
export function Confirm({ text, yes, onYes, onNo, danger = false, busy = false }: { text: ReactNode; yes: string; onYes: () => void; onNo: () => void; danger?: boolean; busy?: boolean }) {
  const no = useRef<HTMLButtonElement>(null)
  useEffect(() => { no.current?.focus() }, [])
  return (
    <div className="lb-confirm" role="group" aria-label={C.confirm}>
      <p>{text}</p>
      <div className="buttons">
        <button ref={no} type="button" className="secondary" onClick={onNo}>{C.cancel}</button>
        <button type="button" className={danger ? 'danger' : 'primary'} disabled={busy} onClick={onYes}>{yes}</button>
      </div>
    </div>
  )
}
