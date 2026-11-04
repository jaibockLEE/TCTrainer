import { useRef, useState } from 'react'
import { AVATARS, AVATAR_NAMES } from '@shared'
import { avatarKeyTarget } from './leaderboardModel'
import './leaderboard.css'

const nameOf = (a: string) => AVATAR_NAMES[AVATARS.indexOf(a)] ?? 'emoji'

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
        <span>Emoji: {nameOf(value)}. {open ? 'Close' : 'Change'}</span>
      </button>
      {open && (
        <div
          id={`${id}-grid`} ref={groupRef} className="lb-avatar-grid" role="radiogroup" aria-label="Choose your emoji"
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
