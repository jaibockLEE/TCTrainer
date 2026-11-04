import { useEffect, useRef, useState } from 'react'
import { formatDuration, loadHelpManifest, type HelpGuide, type HelpManifest } from '../lib/helpGuides'
import { useAuth } from '../lib/auth'
import { TEACHER_ACCESS } from '../lib/labels'
import { Onboarding } from './Onboarding'
import './help.css'

function useOnline(): boolean {
  const [on, setOn] = useState(() => typeof navigator === 'undefined' || navigator.onLine !== false)
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false)
    addEventListener('online', up); addEventListener('offline', down)
    return () => { removeEventListener('online', up); removeEventListener('offline', down) }
  }, [])
  return on
}

function Guide({ g, online }: { g: HelpGuide; online: boolean }) {
  const dur = g.video ? formatDuration(g.video.seconds) : ''
  return (
    <article className="help-guide panel" aria-labelledby={`help-${g.id}`}>
      <h3 id={`help-${g.id}`}>{g.title}</h3>
      <p className="help-meta">{g.audienceLabel}{dur ? ` · Video ${dur}` : ' · Steps and pictures'}</p>
      <p>{g.summary}</p>
      {g.video && online && (
        <video className="help-video" controls preload="none" playsInline poster={g.video.poster} aria-label={`Video: ${g.title}. It has captions and no sound is needed.`}>
          <source src={g.video.src} type="video/mp4" />
          <track kind="captions" src={g.video.captions} srcLang="en" label="English captions" default />
          Your browser cannot play this video. Use the steps below, or download the PDF.
        </video>
      )}
      {g.video && !online && <p className="note help-offline">The video needs an internet connection. The steps below work without one.</p>}
      {g.illustrative && <p className="note">The pictures in this guide are drawings, so your phone may look a little different.</p>}
      <h4>Steps</h4>
      <ol className="help-steps">
        {g.steps.map((s) => (
          <li key={s.n}><span className="help-step-text">{s.text}</span>{s.detail && <span className="help-step-detail">{s.detail}</span>}</li>
        ))}
      </ol>
      <a className="help-pdf" href={g.pdf} download>Download PDF</a>
    </article>
  )
}

/** Help and guides: videos with captions, the same steps as text, and PDFs to print. The list comes from public/help/guides.json (written by `npm run guides`). */
export function HelpView({ onBack, onOpenTeachers }: { onBack?: () => void; onOpenTeachers?: () => void }) {
  const [state, setState] = useState<{ manifest: HelpManifest; cached: boolean } | null | undefined>(undefined)
  const online = useOnline()
  const auth = useAuth()
  const [replay, setReplay] = useState(false)
  const replayBtn = useRef<HTMLButtonElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { headingRef.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    let live = true
    loadHelpManifest().then((r) => { if (live) setState(r) })
    return () => { live = false }
  }, [])

  return (
    <>
    <section className="help panel" aria-labelledby="help-h">
      {onBack && <button type="button" className="secondary help-back" onClick={onBack}>‹ Back</button>}
      <h2 id="help-h" tabIndex={-1} ref={headingRef}>Help and guides</h2>
      <p>Short silent videos with big captions, and the same steps in writing. You can print any guide as a PDF.</p>
      {state === undefined && <p className="note" role="status">Loading the guides…</p>}
      {state === null && <p className="note" role="status">The guides could not be loaded. Check your internet connection and open Help again. You can also read them at tctrainer.app.</p>}
      {state && (
        <>
          {state.cached && !online && <p className="note" role="status">You are offline. The steps are saved on this device; videos and PDFs need internet.</p>}
          {state.manifest.booklets.length > 0 && (
            <div className="help-booklets">
              <h3>Printable booklets</h3>
              <ul>
                {state.manifest.booklets.map((b) => (
                  <li key={b.id}><a className="help-pdf" href={b.pdf} download>{b.title} (PDF)</a><span className="note">{b.summary}</span></li>
                ))}
              </ul>
            </div>
          )}
          {state.manifest.guides.map((g) => <Guide key={g.id} g={g} online={online} />)}
        </>
      )}
      {onOpenTeachers && auth.config.accounts && <button type="button" className="secondary help-replay help-teachers" onClick={onOpenTeachers}>{TEACHER_ACCESS.helpRow}</button>}
      <button type="button" className="secondary help-replay" ref={replayBtn} onClick={() => setReplay(true)}>Replay the intro</button>
    </section>
    {replay && <Onboarding mode="replay" accounts={auth.config.accounts} online={online} onExit={() => { setReplay(false); setTimeout(() => replayBtn.current?.focus(), 0) }} />}
    </>
  )
}
