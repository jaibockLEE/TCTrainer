import { useEffect, useRef } from 'react'
import { playSfx } from '../lib/sfx'
import { levelUpText, type LevelLike } from './xpView'
import './xp.css'

/**
 * A small, dismissible, non-modal card. No confetti and no full screen: a level-up is a quiet
 * milestone. Announced politely to screen readers; plays the level-up sound once.
 */
export function LevelUpCard({ from, to, onClose }: { from: LevelLike; to: LevelLike; onClose: () => void }) {
  const { title, body } = levelUpText(from, to)
  const played = useRef(false)
  useEffect(() => {
    if (played.current) return
    played.current = true
    playSfx('level-up')
  }, [])
  return (
    <div className="levelup-card">
      <div className="levelup-text">
        <strong className="levelup-title"><span aria-hidden="true">★ </span>Level up! {title}</strong>
        <span className="levelup-body">{body}</span>
      </div>
      <button type="button" className="secondary levelup-close" onClick={onClose} aria-label="Dismiss level up message">Dismiss</button>
    </div>
  )
}
