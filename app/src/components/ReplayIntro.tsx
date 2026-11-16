import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useAuth } from '../lib/auth'
import { tr } from '../lib/i18n'
import { Onboarding } from './Onboarding'

export function useOnline(): boolean {
  const [on, setOn] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false)
    addEventListener('online', up); addEventListener('offline', down)
    return () => { removeEventListener('online', up); removeEventListener('offline', down) }
  }, [])
  return on
}

/** "Replay the intro": a button that opens the first-launch intro in replay mode (never touches what the intro remembers); focus returns to the button on exit. Used by Help and by Settings > Help and about. */
export function ReplayIntro({ className, children = tr('Replay the intro', '重看介紹') }: { className?: string; children?: ReactNode }) {
  const [replay, setReplay] = useState(false)
  const btn = useRef<HTMLButtonElement>(null)
  const auth = useAuth()
  const online = useOnline()
  return (
    <>
      <button type="button" className={className} ref={btn} onClick={() => setReplay(true)}>{children}</button>
      {replay && <Onboarding mode="replay" accounts={auth.config.accounts} online={online} onExit={() => { setReplay(false); setTimeout(() => btn.current?.focus(), 0) }} />}
    </>
  )
}
