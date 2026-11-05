import { useEffect, useRef, useState, type ReactNode } from 'react'
import { inviteLink } from '../lib/invite'
import { showCode } from './leaderboardModel'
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
    <div className="lb-code-panel" role="group" aria-labelledby={embedded ? undefined : 'lb-code-h'} aria-label={embedded ? title : undefined}>
      {!embedded && <h2 id="lb-code-h" tabIndex={-1} ref={headRef}>{title}</h2>}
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
        {!embedded && <button type="button" className="secondary" onClick={onDone}>Done</button>}
      </div>
      {!embedded && <p className="note small">You can show this again later from the group's Admin tools.</p>}
    </div>
  )
}

/** An inline "are you sure": the safe button is focused first. */
export function Confirm({ text, yes, onYes, onNo, danger = false, busy = false }: { text: ReactNode; yes: string; onYes: () => void; onNo: () => void; danger?: boolean; busy?: boolean }) {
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
