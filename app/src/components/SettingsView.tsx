import { useEffect, useRef, type KeyboardEvent } from 'react'
import { useAuth } from '../lib/auth'
import { TABS, type SettingsPage } from '../lib/labels'
import { useSettings } from '../lib/settings'
import { settingsSummaries, settingsTarget, visibleSettingsPages } from '../lib/settingsSummaries'
import { SETTINGS_FOCUS_KEY } from './settingsFocus'
import { AccountPage, DataPage, DisplayPage, GoalsPage, HelpPage, LanguagePage, LessonsPage, SettingsPageShell, SoundPage } from './SettingsPages'
import './progress.css'
import './settings.css'

interface Props {
  /** The open page, or undefined for the list. The owner of this state (App) also keeps the browser history entry. */
  page?: SettingsPage
  onPage: (page: SettingsPage | undefined) => void
  onOpenHelp?: () => void
  onOpenTeachers?: () => void
}

/** Settings: a list of seven groups with a live summary each; a row opens one short page. */
export function SettingsView({ page, onPage, onOpenHelp, onOpenTeachers }: Props) {
  const s = useSettings()
  const auth = useAuth()
  const pendingFocus = useRef<string | null>(null)
  const lastOpened = useRef<SettingsPage | null>(null)

  // A one-shot hand-off from elsewhere ("Change goal" on Study, the weekly goal link on Progress): open that page and focus the control.
  useEffect(() => {
    let want: string | null = null
    try { want = sessionStorage.getItem(SETTINGS_FOCUS_KEY); sessionStorage.removeItem(SETTINGS_FOCUS_KEY) } catch { /* ignore */ }
    const target = settingsTarget(want)
    if (!target) return
    pendingFocus.current = target.focusId ?? null
    onPage(target.page)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // After the page (or the list) is on screen: focus the wanted control, or the row we came back from.
  useEffect(() => {
    const id = pendingFocus.current
    if (id && !page) return // the hand-off opens a page first; focus the control once it is there
    const row = !page && lastOpened.current ? lastOpened.current : null
    if (page) lastOpened.current = page
    if (!id && !row) return
    pendingFocus.current = null
    if (row) lastOpened.current = null
    // After App's own scroll-to-top for the new view.
    const timer = window.setTimeout(() => {
      const el = id ? document.getElementById(id) : document.querySelector<HTMLElement>(`[data-settings-row="${row}"]`)
      if (id) el?.scrollIntoView({ block: 'center' })
      el?.focus({ preventScroll: !id })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [page])

  const summaries = settingsSummaries(s, auth)

  if (!page) {
    const rows = visibleSettingsPages(summaries)
    return (
      <section className="settings settings-home panel" aria-labelledby="settings-h">
        <h2 id="settings-h">{TABS.settings}</h2>
        <ul className="settings-rows">
          {rows.map((r) => (
            <li key={r.id}>
              <button type="button" className="settings-row" data-settings-row={r.id} aria-describedby={`settings-sum-${r.id}`} onClick={() => onPage(r.id)}>
                <span className="settings-row-text">
                  <span className="settings-row-title">{r.title}</span>
                  <span className="settings-row-sub" id={`settings-sum-${r.id}`}>{r.summary}</span>
                </span>
                <span className="settings-chev" aria-hidden="true">›</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    )
  }

  const back = () => onPage(undefined)
  // Escape goes back to the list, unless it belongs to something inside the page (an open confirmation, a form field).
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return
    const t = e.target as HTMLElement
    if (t.closest('[role="dialog"], select, input:not([type="checkbox"]):not([type="radio"])')) return
    back()
  }
  return (
    <div className="settings-wrap" onKeyDown={onKeyDown}>
      <SettingsPageShell page={page} onBack={back} key={page}>
        {page === 'account' && <AccountPage />}
        {page === 'goals' && <GoalsPage />}
        {page === 'lessons' && <LessonsPage />}
        {page === 'sound' && <SoundPage />}
        {page === 'display' && <DisplayPage />}
        {page === 'language' && <LanguagePage />}
        {page === 'data' && <DataPage />}
        {page === 'help' && <HelpPage onOpenHelp={onOpenHelp} onOpenTeachers={onOpenTeachers} accountsOn={auth.config.accounts} />}
      </SettingsPageShell>
    </div>
  )
}
