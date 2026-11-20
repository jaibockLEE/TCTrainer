import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  activeDaysIn, activePromptAudience, isPromptDay, localDate, markShown, otherDialogOpen, promptDisabledForTests, promptNow, readShownOn,
  shouldShowActivePrompt, shownThisLaunch, writeShownOn,
} from '../lib/activePrompt'
import { useAuth } from '../lib/auth'
import { countedDays, streakNow } from '../lib/goal'
import { tr } from '../lib/i18n'
import { prefersReducedMotion } from './xpView'
import './activePrompt.css'

/** How long the Study screen settles before the prompt opens, and how long the closing animation runs. */
const SETTLE_MS = 800
const RETRY_MS = 1000
const EXIT_MS = 240

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * "You're one of our most active learners!" A warm dialog asking for feedback on the Study screen's Today part: on Fridays,
 * once a week, for signed-in learners who studied on 3 of the last 7 days (the rule: lib/activePrompt.ts).
 * `active`: Today is on screen and loaded.
 */
export function ActivePrompt({ active, onFeedback }: { active: boolean; onFeedback: () => void }) {
  const auth = useAuth()
  const [activeDays, setActiveDays] = useState<number | undefined>(undefined)
  const audience = activePromptAudience({ status: auth.status, activeDays })
  const [open, setOpen] = useState(false)
  const signedIn = auth.status === 'signed-in'

  // The studied days in the window, read again each time Today appears while signed in on the prompt's day (until it is shown).
  useEffect(() => {
    if (!active || !signedIn || shownThisLaunch() || promptDisabledForTests()) return
    const now = promptNow()
    if (!isPromptDay(now)) return
    let live = true
    countedDays().then((c) => { if (live) setActiveDays(activeDaysIn(c, localDate(now))) }).catch(() => {})
    return () => { live = false }
  }, [active, signedIn])

  // Wait until the screen has settled, then open if nothing else is modal; while another dialog is open, look again later.
  useEffect(() => {
    if (open || !active || audience !== 'yes' || shownThisLaunch() || promptDisabledForTests()) return
    let timer = 0
    const tryOpen = () => {
      const now = promptNow()
      if (shouldShowActivePrompt({ status: auth.status, activeDays, now, lastShownOn: readShownOn(), shownThisLaunch: shownThisLaunch(), onStudyToday: true, blocked: otherDialogOpen() })) {
        markShown()
        writeShownOn(localDate(now)) // once a week, whatever the learner does next
        setOpen(true)
      } else if (!shownThisLaunch() && otherDialogOpen()) timer = window.setTimeout(tryOpen, RETRY_MS)
    }
    timer = window.setTimeout(tryOpen, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [open, active, audience, auth.status, activeDays])

  if (!open) return null
  // On <body>, so nothing the Study screen does to fit its content can move or clip the dialog.
  return createPortal(<PromptDialog onClose={() => setOpen(false)} onFeedback={onFeedback} />, document.body)
}

function PromptDialog({ onClose, onFeedback }: { onClose: () => void; onFeedback: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  const primary = useRef<HTMLButtonElement>(null)
  const [closing, setClosing] = useState(false)
  const [streak, setStreak] = useState(0)
  const restoreFocus = useRef(true)

  useEffect(() => {
    let live = true
    streakNow(promptNow()).then((s) => { if (live) setStreak(s.streak) }).catch(() => {})
    return () => { live = false }
  }, [])

  // Focus goes to "Give feedback", stays inside, and goes back where it was when the dialog closes (unless Feedback opened).
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    primary.current?.focus({ preventScroll: true })
    const back = (e: FocusEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) primary.current?.focus({ preventScroll: true })
    }
    document.addEventListener('focusin', back)
    return () => {
      document.removeEventListener('focusin', back)
      if (restoreFocus.current && before?.isConnected && before !== document.body) before.focus({ preventScroll: true })
    }
  }, [])

  const leave = (then?: () => void) => {
    if (closing) return
    if (then) restoreFocus.current = false
    const done = () => { onClose(); then?.() }
    if (prefersReducedMotion()) { done(); return }
    setClosing(true)
    window.setTimeout(done, EXIT_MS)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); leave(); return }
    if (e.key !== 'Tab') return
    const items = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((el) => !el.hasAttribute('disabled'))
    if (items.length === 0) { e.preventDefault(); return }
    const first = items[0]
    const last = items[items.length - 1]
    const at = document.activeElement
    if (e.shiftKey && (at === first || at === box.current)) { e.preventDefault(); last.focus() }
    else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus() }
  }

  return (
    <div className={`ap-backdrop${closing ? ' closing' : ''}`} data-testid="active-prompt" onClick={(e) => { if (e.target === e.currentTarget) leave() }}>
      <div className="ap-card" role="dialog" aria-modal="true" aria-labelledby="ap-title" aria-describedby="ap-text" ref={box} onKeyDown={onKeyDown}>
        <ActiveArt />
        <h2 id="ap-title">
          {tr("You're one of our most active learners!", '你是我們最活躍的學習者之一！')} <span aria-hidden="true">🎉</span>
        </h2>
        {streak >= 2 && (
          <p className="ap-stat">
            <span aria-hidden="true">🔥 </span>{tr(`${streak}-day streak`, `連續學習 ${streak} 天`)}
          </p>
        )}
        <p id="ap-text">
          {tr('Thank you for studying with TC Trainer so often. Would you share what you think? Your feedback helps make the app better.',
            '謝謝你這麼常用 TC Trainer 學習。願意跟我們分享你的想法嗎？你的意見能幫助我們把 App 做得更好。')}
        </p>
        <div className="ap-actions">
          <button ref={primary} type="button" className="primary wide" onClick={() => leave(onFeedback)}>{tr('Give feedback', '提供意見')}</button>
          <button type="button" className="secondary wide" onClick={() => leave()}>{tr('Maybe later', '下次再說')}</button>
        </div>
      </div>
    </div>
  )
}

/** Confetti: angle (deg), distance (px), colour, shape. Fixed, so every launch looks the same and nothing is random in tests. */
const CONFETTI: [number, number, string, 'r' | 'c'][] = [
  [-160, 92, '#ffd21f', 'r'], [-135, 104, '#1e5bbf', 'c'], [-112, 86, '#ff4b2b', 'r'], [-90, 98, '#2a7430', 'c'],
  [-68, 88, '#c45cf5', 'r'], [-45, 106, '#ff9a1f', 'c'], [-20, 92, '#3db8ff', 'r'], [5, 80, '#ffd21f', 'c'],
  [175, 82, '#ff4b2b', 'c'], [-150, 64, '#ff9a1f', 'c'], [-30, 66, '#c45cf5', 'c'], [-100, 62, '#3db8ff', 'r'],
]

/** The picture: a glowing flame on a ring, sparkles twinkling and a burst of confetti. Inline SVG and CSS only. */
function ActiveArt() {
  return (
    <div className="ap-art" aria-hidden="true">
      <span className="ap-glow" />
      {CONFETTI.map(([a, d, color, shape], i) => {
        const rad = (a * Math.PI) / 180
        return (
          <span
            key={i} className={`ap-confetti ${shape === 'c' ? 'round' : ''}`}
            style={{ '--x': `${Math.round(Math.cos(rad) * d)}px`, '--y': `${Math.round(Math.sin(rad) * d * 0.62)}px`, '--r': `${(i * 67) % 360}deg`, '--d': `${i * 18}ms`, background: color } as React.CSSProperties}
          />
        )
      })}
      <svg className="ap-flame" viewBox="0 0 120 120" width="112" height="112">
        <defs>
          <radialGradient id="ap-ring" cx="50%" cy="45%" r="55%">
            <stop offset="0%" stopColor="#fff6b0" />
            <stop offset="70%" stopColor="#ffd21f" />
            <stop offset="100%" stopColor="#f2a100" />
          </radialGradient>
          <linearGradient id="ap-outer" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#c1121f" />
            <stop offset="55%" stopColor="#ff4b2b" />
            <stop offset="100%" stopColor="#ff9a1f" />
          </linearGradient>
          <linearGradient id="ap-inner" x1="0" y1="1" x2="0" y2="0">
            <stop offset="0%" stopColor="#ff9a1f" />
            <stop offset="100%" stopColor="#fff6b0" />
          </linearGradient>
        </defs>
        <circle cx="60" cy="64" r="44" fill="url(#ap-ring)" opacity="0.35" />
        <circle cx="60" cy="64" r="44" fill="none" stroke="#f2a100" strokeWidth="3" strokeDasharray="4 7" strokeLinecap="round" className="ap-ring" />
        <g className="ap-fire">
          <path d="M60 14c6 16 26 28 26 52a26 26 0 0 1-52 0c0-12 6-20 12-26 0 10 4 16 9 18-2-16 1-30 5-44z" fill="url(#ap-outer)" />
          <path d="M60 50c4 9 14 15 14 27a14 14 0 0 1-28 0c0-7 4-12 7-15 1 6 3 9 5 10-1-8 0-15 2-22z" fill="url(#ap-inner)" />
        </g>
      </svg>
      <svg className="ap-spark s1" viewBox="0 0 20 20" width="20" height="20"><path d="M10 0l2.4 7.6L20 10l-7.6 2.4L10 20l-2.4-7.6L0 10l7.6-2.4z" fill="#ffd21f" /></svg>
      <svg className="ap-spark s2" viewBox="0 0 20 20" width="14" height="14"><path d="M10 0l2.4 7.6L20 10l-7.6 2.4L10 20l-2.4-7.6L0 10l7.6-2.4z" fill="#ff9a1f" /></svg>
      <svg className="ap-spark s3" viewBox="0 0 20 20" width="16" height="16"><path d="M10 0l2.4 7.6L20 10l-7.6 2.4L10 20l-2.4-7.6L0 10l7.6-2.4z" fill="#3db8ff" /></svg>
    </div>
  )
}
