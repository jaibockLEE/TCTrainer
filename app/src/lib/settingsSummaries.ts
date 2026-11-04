import type { AuthState } from './auth'
import { DEFAULT_GOAL } from './goal'
import { SETTINGS_PAGES, type SettingsPage } from './labels'
import type { Settings } from './settings'

type AuthLike = Pick<AuthState, 'status' | 'email'> & { config: Pick<AuthState['config'], 'accounts'> }

const onOff = (b: boolean): string => (b ? 'on' : 'off')

/**
 * One short live line per Settings page, shown on the Settings list (UI redesign plan, section 2.4/2.6).
 * Pure: a function of the saved settings and the sign-in state, no storage of its own.
 * `account` is null when the server has accounts turned off: the list then shows no Account row at all.
 */
export function settingsSummaries(s: Settings, auth: AuthLike): Record<SettingsPage, string | null> {
  const account = !auth.config.accounts ? null
    : auth.status === 'loading' ? 'Checking your account…'
    : auth.status === 'signed-in' ? `Signed in as ${auth.email ?? 'your account'}`
    : auth.status === 'expired' ? 'Signed out. Sign in again to keep syncing'
    : 'Not signed in'
  const reading = s.reading === 'both' ? 'Pinyin + Zhuyin' : s.reading === 'zhuyin' ? 'Zhuyin' : 'Pinyin'
  return {
    account,
    goals: `Goal: ${s.dailyGoal ?? DEFAULT_GOAL} answers a day · Reminders ${s.notifications ? `on at ${s.reminderTime}` : 'off'}`,
    lessons: `${s.newPerDay} new words a day · Hearts ${onOff(s.lessonHearts)}`,
    sound: `Sound ${onOff(s.soundEffects)} · Speech check ${onOff(s.voiceWordCheck)}`,
    display: `${reading} · Tone colors ${onOff(s.toneColors)}`,
    data: 'Backup, restore and reset',
    help: 'Guides, the intro and version',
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
