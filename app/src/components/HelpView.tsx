import { useEffect, useRef, useState } from 'react'
import { LANG, tr } from '../lib/i18n'
import { formatDuration, loadHelpManifest, saveHelpLang, savedHelpLang, visibleTo, type HelpGuide, type HelpLang, type HelpManifest } from '../lib/helpGuides'
import { useTeacherStatus } from '../lib/useIsTeacher'
import { ReplayIntro, useOnline } from './ReplayIntro'
import { useAuth } from '../lib/auth'
import { TEACHER_ACCESS } from '../lib/labels'
import './settings.css'
import './help.css'

/** "For learners · Video 1 min 20 s" / "For teachers · Steps and pictures". */
const meta = (g: HelpGuide): string => {
  const dur = g.video ? formatDuration(g.video.seconds) : ''
  return `${g.audienceLabel}${dur ? tr(` · Video ${dur}`, ` · 影片 ${dur}`) : g.video ? tr(' · Video', ' · 影片') : tr(' · Steps and pictures', ' · 步驟和圖片')}`
}

/** The language attribute for guide text in `lang` (screen readers read Chinese guides with a Chinese voice). */
const langAttr = (lang: HelpLang) => (lang === 'en' ? 'en' : 'zh-Hant-TW')

/** English | 中文: which language the guides (text, captions, narration, PDFs) are in. Each button names its language in itself. */
function GuideLangSwitch({ lang, onLang }: { lang: HelpLang; onLang: (l: HelpLang) => void }) {
  return (
    <div className="help-lang" role="group" aria-label={tr('Guide language', '教學語言')}>
      {([['en', 'English', 'en'], ['zh-TW', '中文', 'zh-Hant-TW']] as const).map(([id, label, attr]) => (
        <button key={id} type="button" lang={attr} className={`help-lang-btn${lang === id ? ' on' : ''}`} aria-pressed={lang === id} data-help-lang={id} onClick={() => onLang(id)}>{label}</button>
      ))}
    </div>
  )
}

function GuidePage({ g, lang, next, online, onBack, onNext }: { g: HelpGuide; lang: HelpLang; next?: HelpGuide; online: boolean; onBack: () => void; onNext: (id: string) => void }) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  // The video (or its poster) may be missing from the server; then the page shows the written steps and the PDF.
  const [videoFailed, setVideoFailed] = useState(false)
  useEffect(() => { setVideoFailed(false); headingRef.current?.focus({ preventScroll: true }) }, [g.id])
  return (
    <section className="help help-guide-page panel" aria-labelledby="help-guide-h">
      <div className="page-head">
        <button type="button" className="secondary help-back" onClick={onBack}>{tr("‹ Back to Help", "‹ 返回說明")}</button>
        <h2 id="help-guide-h" tabIndex={-1} ref={headingRef} lang={langAttr(lang)}>{g.title}</h2>
      </div>
      <p className="help-meta">{meta(g)}</p>
      <p lang={langAttr(lang)}>{g.summary}</p>
      {g.video && online && !videoFailed && (
        <video key={g.id} className="help-video" controls preload="none" playsInline poster={g.video.poster} aria-label={tr(`Video: ${g.title}. It has captions and no sound is needed.`, `影片：${g.title}。有字幕，不開聲音也能看。`)}>
          <source src={g.video.src} type="video/mp4" onError={() => setVideoFailed(true)} />
          <track kind="captions" src={g.video.captions} srcLang={langAttr(lang)} label={lang === 'en' ? 'English captions' : '中文字幕'} default />
          {tr("Your browser cannot play this video. Use the steps below, or download the PDF.", "你的瀏覽器無法播放這部影片。請看下面的步驟，或下載 PDF。")}
        </video>
      )}
      {g.video && !online && <p className="note help-offline">{tr("The video needs an internet connection. The steps below work without one.", "影片需要網路。下面的步驟不用網路也能看。")}</p>}
      {g.video && online && videoFailed && <p className="note help-offline">{tr("The video could not be loaded right now. The steps below have the same information.", "現在無法載入影片。下面的步驟有一樣的內容。")}</p>}
      {g.illustrative && <p className="note">{tr("The pictures in this guide are drawings, so your phone may look a little different.", "這份教學裡的圖片是畫的，所以你的手機看起來可能有點不一樣。")}</p>}
      <a className="help-pdf" href={g.pdf} download>{tr("Download PDF", "下載 PDF")}</a>
      <h3>{tr("Steps", "步驟")}</h3>
      <ol className="help-steps" lang={langAttr(lang)}>
        {g.steps.map((s) => (
          <li key={s.n}><span className="help-step-text">{s.text}</span>{s.detail && <span className="help-step-detail">{s.detail}</span>}</li>
        ))}
      </ol>
      {next && <button type="button" className="secondary help-next" onClick={() => onNext(next.id)}>{tr('Next guide: ', '下一個教學：')}{next.title} ›</button>}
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
  // `loaded` remembers which language it was loaded for, so a switch never shows the other language's list for a moment.
  const [loaded, setLoaded] = useState<{ for: HelpLang; value: { manifest: HelpManifest; cached: boolean; fallback?: boolean } | null } | undefined>(undefined)
  // The guides' language: what was last chosen here, else the app's language. Chinese guides that are not published yet fall back to English.
  const [lang, setLangState] = useState<HelpLang>(() => savedHelpLang(LANG))
  const setLang = (l: HelpLang) => { saveHelpLang(l); setLangState(l) }
  const online = useOnline()
  const auth = useAuth()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const lastOpened = useRef<string | null>(null)
  useEffect(() => {
    let live = true
    void (async () => {
      const r = await loadHelpManifest(fetch, lang)
      if (!live) return
      if (r || lang === 'en') { setLoaded({ for: lang, value: r }); return }
      const en = await loadHelpManifest(fetch, 'en')
      if (live) setLoaded({ for: lang, value: en ? { ...en, fallback: true } : null })
    })()
    return () => { live = false }
  }, [lang])
  const state = loaded && loaded.for === lang ? loaded.value : undefined
  const shownLang: HelpLang = state?.fallback ? 'en' : lang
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
    return <GuidePage g={open} lang={shownLang} next={guides[index + 1]} online={online} onBack={() => onGuide(undefined)} onNext={(id) => { window.scrollTo(0, 0); onGuide(id) }} />
  }

  return (
    <section className="help panel" aria-labelledby="help-h">
      <div className="page-head">
        {onBack && <button type="button" className="secondary help-back" onClick={onBack}>{tr("‹ Back", "‹ 返回")}</button>}
        <h2 id="help-h" tabIndex={-1} ref={headingRef}>{tr("Help and guides", "說明與教學")}</h2>
        <GuideLangSwitch lang={lang} onLang={setLang} />
      </div>
      {state?.fallback && <p className="note" role="status" lang="zh-Hant-TW">中文教學還在準備中，先顯示英文版。</p>}
      <p>{tr("Short videos with a voice and big captions, and the same steps in writing. Tap a guide to open it.", "有語音和大字幕的短影片，以及一樣的文字步驟。點一個教學打開它。")}</p>
      {state === undefined && <p className="note" role="status">{tr("Loading the guides…", "正在載入教學…")}</p>}
      {state === null && <p className="note" role="status">{tr("The guides could not be loaded. Check your internet connection and open Help again. You can also read them at tctrainer.app.", "無法載入教學。請檢查網路連線，再打開說明一次。你也可以在 tctrainer.app 閱讀。")}</p>}
      {state && (
        <>
          {state.cached && !online && <p className="note" role="status">{tr("You are offline. The steps are saved on this device; videos and PDFs need internet.", "你現在離線。步驟已存在這台裝置上；影片和 PDF 需要網路。")}</p>}
          <ul className="settings-rows help-list" lang={langAttr(shownLang)}>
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
                  <span className="help-hint" aria-hidden="true">{g.video ? tr('Video', '影片') : 'PDF'}</span>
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
