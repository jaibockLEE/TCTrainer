import { useRef, useState } from 'react'
import { AVATARS, AVATAR_NAMES } from '@shared'
import { isZh } from '../lib/i18n'
import { AVATAR_NAMES_ZH, INVITE } from '../lib/l10n/friends'
import { avatarKeyTarget } from './leaderboardModel'
import './leaderboard.css'

const NAMES = isZh ? AVATAR_NAMES_ZH : AVATAR_NAMES
const nameOf = (a: string) => NAMES[AVATARS.indexOf(a)] ?? INVITE.emoji

/**
 * A compact emoji picker: a button showing the current emoji that expands to a radio group (one 44px option per
 * emoji, arrow keys / Home / End move and select, roving tabindex, Escape closes). Prefilled by the caller.
 */
export function AvatarPicker({ id, value, onChange }: { id: string; value: string; onChange: (a: string) => void }) {
  const [open, setOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const groupRef = useRef<HTMLDivElement>(null)
  const idx = Math.max(0, AVATARS.indexOf(value))
  const move = (to: number) => {
    onChange(AVATARS[to]!)
    setTimeout(() => groupRef.current?.querySelectorAll<HTMLElement>('[role=radio]')[to]?.focus(), 0)
  }
  return (
    <div className="lb-avatar-picker">
      <button
        ref={toggleRef} type="button" className="secondary lb-avatar-toggle" aria-expanded={open} aria-controls={`${id}-grid`}
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true" className="lb-avatar-current">{value}</span>
        <span>{INVITE.emojiToggle(nameOf(value), open)}</span>
      </button>
      {open && (
        <div
          id={`${id}-grid`} ref={groupRef} className="lb-avatar-grid" role="radiogroup" aria-label={INVITE.chooseEmoji}
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); toggleRef.current?.focus(); return }
            const to = avatarKeyTarget(e.key, idx, AVATARS.length)
            if (to !== null) { e.preventDefault(); move(to) }
          }}
        >
          {AVATARS.map((a, i) => (
            <button
              key={a} type="button" role="radio" aria-checked={a === value} aria-label={nameOf(a)} tabIndex={i === idx ? 0 : -1}
              className={a === value ? 'lb-avatar-opt is-on' : 'lb-avatar-opt'} onClick={() => onChange(a)}
            >
              <span aria-hidden="true">{a}</span>
              {a === value && <span className="lb-avatar-tick" aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
