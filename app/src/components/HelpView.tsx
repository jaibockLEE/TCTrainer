import { useEffect, useRef, useState } from 'react'
import { formatDuration, loadHelpManifest, visibleTo, type HelpGuide, type HelpManifest } from '../lib/helpGuides'
import { useTeacherStatus } from '../lib/useIsTeacher'
import { ReplayIntro, useOnline } from './ReplayIntro'
import { useAuth } from '../lib/auth'
import { TEACHER_ACCESS } from '../lib/labels'
import './settings.css'
import './help.css'

/** "For learners · Video 1 min 20 s" / "For teachers · Steps and pictures". */
const meta = (g: HelpGuide): string => {
  const dur = g.video ? formatDuration(g.video.seconds) : ''
  return `${g.audienceLabel}${dur ? ` · Video ${dur}` : g.video ? ' · Video' : ' · Steps and pictures'}`
}

function GuidePage({ g, next, online, onBack, onNext }: { g: HelpGuide; next?: HelpGuide; online: boolean; onBack: () => void; onNext: (id: string) => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The video (or its poster) may be missing from the server; then the page shows the written steps and the PDF.
  const [videoFailed, setVideoFailed] = useState(false)
  useEffect(() => { setVideoFailed(false); headingRef.current?.focus({ preventScroll: true }) }, [g.id])
  return (
    <section className="help help-guide-page panel" aria-labelledby="help-guide-h">
      <div className="page-head">
        <button type="button" className="secondary help-back" onClick={onBack}>‹ Back to Help</button>
        <h2 id="help-guide-h" tabIndex={-1} ref={headingRef}>{g.title}</h2>
      </div>
      <p className="help-meta">{meta(g)}</p>
      <p>{g.summary}</p>
      {g.video && online && !videoFailed && (
        <video key={g.id} className="help-video" controls preload="none" playsInline poster={g.video.poster} aria-label={`Video: ${g.title}. It has captions and no sound is needed.`}>
          <source src={g.video.src} type="video/mp4" onError={() => setVideoFailed(true)} />
          <track kind="captions" src={g.video.captions} srcLang="en" label="English captions" default />
          Your browser cannot play this video. Use the steps below, or download the PDF.
        </video>
      )}
      {g.video && !online && <p className="note help-offline">The video needs an internet connection. The steps below work without one.</p>}
      {g.video && online && videoFailed && <p className="note help-offline">The video could not be loaded right now. The steps below have the same information.</p>}
      {g.illustrative && <p className="note">The pictures in this guide are drawings, so your phone may look a little different.</p>}
      <a className="help-pdf" href={g.pdf} download>Download PDF</a>
      <h3>Steps</h3>
      <ol className="help-steps">
        {g.steps.map((s) => (
          <li key={s.n}><span className="help-step-text">{s.text}</span>{s.detail && <span className="help-step-detail">{s.detail}</span>}</li>
        ))}
      </ol>
      {next && <button type="button" className="secondary help-next" onClick={() => onNext(next.id)}>Next guide: {next.title} ›</button>}
    </section>
  )
}

/**
 * Help and guides: a list (booklets first, then one row per guide); a row opens that guide's own page (video with captions, PDF,
 * written steps). The list comes from public/help/guides.json (written by `npm run guides`); the videos and PDFs are published
 * as release assets and copied next to it at deploy time, so any of them can be missing: the steps never are.
 * App owns which guide is open (and its browser-history entry), like the Settings pages.
 *
 * Who sees what: teacher guides (and the Teacher guide booklet) are listed only for teachers (admin/super accounts); everyone
 * else sees the `for: 'everyone'` guides, which include "How to ask for teacher access". While the session is still loading,
 * or signed out, a person counts as not a teacher. This is a UI-level separation only: the PDFs and videos are public static
 * files, so hiding the rows and links hides them from the page, it does not protect the content from anyone with the URL.
 * A deep link or history entry to a guide the person may not see falls back to the list.
 */
export function HelpView({ guideId, onGuide, onBack, onOpenTeachers }: { guideId?: string; onGuide?: (id: string | undefined) => void; onBack?: () => void; onOpenTeachers?: () => void }) {
  const [state, setState] = useState<{ manifest: HelpManifest; cached: boolean } | null | undefined>(undefined)
  const online = useOnline()
  const auth = useAuth()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const lastOpened = useRef<string | null>(null)
  useEffect(() => {
    let live = true
    loadHelpManifest().then((r) => { if (live) setState(r) })
    return () => { live = false }
  }, [])
  const { isTeacher, known } = useTeacherStatus()
  const guides = visibleTo(state?.manifest.guides ?? [], isTeacher)
  const booklets = visibleTo(state?.manifest.booklets ?? [], isTeacher)
  const index = guideId ? guides.findIndex((g) => g.id === guideId) : -1
  const open = index >= 0 ? guides[index] : undefined
  // A guide that is hidden from this person (or no longer exists): go back to the list once we know who they are.
  const hiddenLink = !!guideId && !open && !!state && known
  useEffect(() => { if (hiddenLink) onGuide?.(undefined) }, [hiddenLink, onGuide])

  // On the list: focus the heading, or the row we came back from.
  useEffect(() => {
    if (open) { lastOpened.current = open.id; return }
    const row = lastOpened.current
    lastOpened.current = null
    const el = row ? document.querySelector<HTMLElement>(`[data-help-row="${row}"]`) : null
    ;(el ?? headingRef.current)?.focus({ preventScroll: true })
  }, [open])

  if (open && onGuide) {
    return <GuidePage g={open} next={guides[index + 1]} online={online} onBack={() => onGuide(undefined)} onNext={(id) => { window.scrollTo(0, 0); onGuide(id) }} />
  }

  return (
    <section className="help panel" aria-labelledby="help-h">
      <div className="page-head">
        {onBack && <button type="button" className="secondary help-back" onClick={onBack}>‹ Back</button>}
        <h2 id="help-h" tabIndex={-1} ref={headingRef}>Help and guides</h2>
      </div>
      <p>Short videos with a voice and big captions, and the same steps in writing. Tap a guide to open it.</p>
      {state === undefined && <p className="note" role="status">Loading the guides…</p>}
      {state === null && <p className="note" role="status">The guides could not be loaded. Check your internet connection and open Help again. You can also read them at tctrainer.app.</p>}
      {state && (
        <>
          {state.cached && !online && <p className="note" role="status">You are offline. The steps are saved on this device; videos and PDFs need internet.</p>}
          <ul className="settings-rows help-list">
            {booklets.map((b) => (
              <li key={b.id}>
                <a className="settings-row help-row" href={b.pdf} download aria-label={`${b.title} (PDF)`}>
                  <span className="settings-row-text">
                    <span className="settings-row-title">{b.title}</span>
                    <span className="settings-row-sub">{b.summary}</span>
                  </span>
                  <span className="help-hint" aria-hidden="true">PDF</span>
                </a>
              </li>
            ))}
            {guides.map((g) => (
              <li key={g.id}>
                <button type="button" className="settings-row help-row" data-help-row={g.id} onClick={() => onGuide?.(g.id)}>
                  <span className="settings-row-text">
                    <span className="settings-row-title">{g.title}</span>
                    <span className="settings-row-sub">{meta(g)}</span>
                  </span>
                  <span className="help-hint" aria-hidden="true">{g.video ? 'Video' : 'PDF'}</span>
                  <span className="settings-chev" aria-hidden="true">›</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {onOpenTeachers && auth.config.accounts && <button type="button" className="secondary help-teachers" onClick={onOpenTeachers}>{TEACHER_ACCESS.helpRow}</button>}
      <ReplayIntro className="secondary help-replay" />
    </section>
  )
}
