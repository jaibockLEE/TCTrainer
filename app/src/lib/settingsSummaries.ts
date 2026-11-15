import type { AuthState } from './auth'
import { DEFAULT_GOAL } from './goal'
import { tr, UI_LANGS } from './i18n'
import { SETTINGS_PAGES, type SettingsPage } from './labels'
import type { Settings } from './settings'

type AuthLike = Pick<AuthState, 'status' | 'email'> & { config: Pick<AuthState['config'], 'accounts'> }

const onOff = (b: boolean): string => (b ? tr('on', '開') : tr('off', '關'))

/**
 * One short live line per Settings page, shown on the Settings list (UI redesign plan, section 2.4/2.6).
 * Pure: a function of the saved settings and the sign-in state, no storage of its own.
 * `account` is null when the server has accounts turned off: the list then shows no Account row at all.
 */
export function settingsSummaries(s: Settings, auth: AuthLike): Record<SettingsPage, string | null> {
  const account = !auth.config.accounts ? null
    : auth.status === 'loading' ? tr('Checking your account…', '正在確認帳號…')
    : auth.status === 'signed-in' ? tr(`Signed in as ${auth.email ?? 'your account'}`, `已登入：${auth.email ?? '你的帳號'}`)
    : auth.status === 'expired' ? tr('Signed out. Sign in again to keep syncing', '已登出。請再登入一次以繼續同步')
    : tr('Not signed in', '尚未登入')
  const reading = s.reading === 'both' ? tr('Pinyin + Zhuyin', '拼音＋注音') : s.reading === 'zhuyin' ? tr('Zhuyin', '注音') : tr('Pinyin', '拼音')
  // The language is named only when it is not English, so the English summary stays as it was.
  const lang = s.uiLang === 'zh-TW' ? ` · ${UI_LANGS.find((l) => l.id === 'zh-TW')!.label}` : ''
  return {
    account,
    goals: tr(`Goal: ${s.dailyGoal ?? DEFAULT_GOAL} answers a day · Reminders ${s.notifications ? `on at ${s.reminderTime}` : 'off'}`,
      `目標：每天 ${s.dailyGoal ?? DEFAULT_GOAL} 題 · 提醒${s.notifications ? `：${s.reminderTime}` : '關'}`),
    lessons: tr(`${s.newPerDay} new words a day · Hearts ${onOff(s.lessonHearts)}`, `每天 ${s.newPerDay} 個新單字 · 愛心${onOff(s.lessonHearts)}`),
    sound: tr(`Sound ${onOff(s.soundEffects)} · Speech check ${onOff(s.voiceWordCheck)}`, `音效${onOff(s.soundEffects)} · 語音檢查${onOff(s.voiceWordCheck)}`),
    display: tr(`${reading} · Tone colors ${onOff(s.toneColors)}`, `${reading} · 聲調顏色${onOff(s.toneColors)}`) + lang,
    data: tr('Backup, restore and reset', '備份、還原和重設'),
    help: tr('Guides, the intro and version', '教學、介紹和版本'),
  }
}

/** The rows the list shows, in order: every page whose summary is not null. */
export function visibleSettingsPages(summaries: Record<SettingsPage, string | null>): { id: SettingsPage; title: string; summary: string }[] {
  return SETTINGS_PAGES.flatMap((p) => (summaries[p.id] === null ? [] : [{ id: p.id, title: p.title, summary: summaries[p.id] as string }]))
}

/**
 * Maps the one-shot hand-off value (sessionStorage, components/settingsFocus.ts) to a page and the element id to focus there.
 * Unknown values open the list (null).
 */
export function settingsTarget(want: string | null): { page: SettingsPage; focusId?: string } | null {
  switch (want) {
    case 'daily-goal': return { page: 'goals', focusId: 'settings-daily-goal' }
    case 'weekly-goal': return { page: 'goals', focusId: 'settings-weekly-goal' }
    case 'account': return { page: 'account' }
    case 'backup': return { page: 'data' }
    case 'help': return { page: 'help' }
    default: return null
  }
}
