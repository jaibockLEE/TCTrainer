import { useEffect, useRef, useState } from 'react'
import type { Completion } from '../lib/goal'
import { tr } from '../lib/i18n'

const MILESTONES = [7, 14, 30, 50, 100, 150, 200, 365, 500, 1000]
const isMilestone = (streak: number) => MILESTONES.includes(streak) || (streak > 0 && streak % 100 === 0)
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

/**
 * Full-screen "day complete" celebration: confetti, the streak ticking up,
 * and today's numbers. With reduced motion it's a still screen. Nothing
 * flashes, and it closes with Continue, Enter or Escape.
 */
export function Celebration({ completion, onClose }: { completion: Completion; onClose: () => void }) {
  const { stats, streak, earnedFreeze } = completion
  const days = streak.streak
  const milestone = isMilestone(days)
  const [shown, setShown] = useState(() => (reducedMotion() ? days : Math.max(0, days - 1)))
  const canvas = useRef<HTMLCanvasElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    button.current?.focus()
    if (reducedMotion()) return
    navigator.vibrate?.(milestone ? [60, 60, 120] : 60)
    const tick = setTimeout(() => setShown(days), 700)
    let canceled = false
    let stop = () => {}
    import('canvas-confetti').then(({ default: confetti }) => {
      if (canceled || !canvas.current) return
      const fire = confetti.create(canvas.current, { resize: true, useWorker: true, disableForReducedMotion: true })
      stop = () => fire.reset()
      const colors = ['#ff8a00', '#ffd23f', '#2e7d32', '#1e5bbf', '#c62828']
      const end = Date.now() + (milestone ? 2500 : 1200)
      const burst = () => {
        if (canceled) return
        fire({ particleCount: milestone ? 7 : 4, angle: 60, spread: 60, origin: { x: 0, y: 0.75 }, colors })
        fire({ particleCount: milestone ? 7 : 4, angle: 120, spread: 60, origin: { x: 1, y: 0.75 }, colors })
        if (Date.now() < end) requestAnimationFrame(burst)
      }
      fire({ particleCount: milestone ? 160 : 90, spread: 100, startVelocity: 45, origin: { y: 0.55 }, colors })
      burst()
    }).catch(() => { /* no confetti offline before the chunk is cached; the screen still works */ })
    return () => { canceled = true; clearTimeout(tick); stop() }
  }, [days, milestone])

  // While open, keys belong to this screen, not the exercise underneath it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') { e.preventDefault(); button.current?.focus(); return }
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClose() }
      e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', onKey, { capture: true })
    return () => window.removeEventListener('keydown', onKey, { capture: true })
  }, [onClose])

  const title = milestone ? tr(`${days}-day streak!`, `連續 ${days} 天！`) : tr('Day complete!', '今天完成了！')
  return (
    <div className={`celebration${milestone ? ' milestone' : ''}`} role="dialog" aria-modal="true" aria-labelledby="celebration-title" aria-describedby="celebration-detail">
      <canvas ref={canvas} className="celebration-confetti" aria-hidden="true" />
      <div className="celebration-body">
        <div className="celebration-flame" aria-hidden="true">🔥</div>
        <h2 id="celebration-title">{title}</h2>
        <p className="celebration-streak" aria-hidden="true">
          {tr('', '連續 ')}<span key={shown} className="celebration-count">{shown}</span>{tr(` day${shown === 1 ? '' : 's'} in a row`, ' 天')}
        </p>
        <p id="celebration-detail" className="celebration-detail">
          {tr(`${milestone ? 'What a run. ' : ''}You finished today's goal. Your streak is ${days} day${days === 1 ? '' : 's'}.`,
            `${milestone ? '太厲害了！' : ''}你完成了今天的目標，已經連續 ${days} 天。`)}
        </p>
        <ul className="celebration-stats">
          <li><strong>{stats.answers}</strong><span>{tr('answers', '個答案')}</span></li>
          <li><strong>{Math.round(stats.accuracy * 100)}%</strong><span>{tr('right', '答對')}</span></li>
          <li><strong>{stats.minutes}</strong><span>{tr(`minute${stats.minutes === 1 ? '' : 's'}${stats.lessonMinutes > 0 ? ` (${stats.lessonMinutes} in lessons)` : ''}`, `分鐘${stats.lessonMinutes > 0 ? `（課程 ${stats.lessonMinutes} 分鐘）` : ''}`)}</span></li>
        </ul>
        {earnedFreeze && (
          <p className="celebration-freeze"><span aria-hidden="true">❄</span> {tr('You earned a streak freeze. It covers one missed day.', '你得到一個連續保護，可以補一天沒練習的日子。')}</p>
        )}
        <button ref={button} className="primary celebration-continue" onClick={onClose}>{tr('Continue', '繼續')}</button>
      </div>
    </div>
  )
}
