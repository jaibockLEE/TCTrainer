import { describe, expect, it } from 'vitest'
import { SETTINGS_PAGES } from './labels'
import { settingsSummaries, settingsTarget, visibleSettingsPages } from './settingsSummaries'

const base = {
  reading: 'pinyin', toneColors: true, newPerDay: 10, dailyGoal: null, notifications: false, reminderTime: '12:00',
  lessonHearts: true, soundEffects: true, voiceWordCheck: true,
} as never
const out = { config: { accounts: true }, status: 'signed-out' as const }

describe('settingsSummaries', () => {
  it('describes the defaults', () => {
    const s = settingsSummaries(base, out)
    expect(s.account).toBe('Not signed in')
    expect(s.goals).toBe('Goal: 20 answers a day · Reminders off')
    expect(s.lessons).toBe('10 new words a day · Hearts on')
    expect(s.sound).toBe('Sound on · Speech check on')
    expect(s.display).toBe('Pinyin · Tone colors on')
  })
  it('follows the settings', () => {
    const s = settingsSummaries({ ...(base as object), dailyGoal: 40, notifications: true, reminderTime: '07:30', newPerDay: 5, lessonHearts: false, soundEffects: false, voiceWordCheck: false, reading: 'both', toneColors: false } as never, out)
    expect(s.goals).toBe('Goal: 40 answers a day · Reminders on at 07:30')
    expect(s.lessons).toBe('5 new words a day · Hearts off')
    expect(s.sound).toBe('Sound off · Speech check off')
    expect(s.display).toBe('Pinyin + Zhuyin · Tone colors off')
    expect(settingsSummaries({ ...(base as object), reading: 'zhuyin' } as never, out).display).toBe('Zhuyin · Tone colors on')
  })
  it('covers the account states', () => {
    expect(settingsSummaries(base, { config: { accounts: true }, status: 'signed-in', email: 'j***@x.com' }).account).toBe('Signed in as j***@x.com')
    expect(settingsSummaries(base, { config: { accounts: true }, status: 'loading' }).account).toMatch(/Checking/)
    expect(settingsSummaries(base, { config: { accounts: true }, status: 'expired' }).account).toMatch(/Sign in again/)
    expect(settingsSummaries(base, { config: { accounts: false }, status: 'signed-out' }).account).toBeNull()
  })
  it('lists all eight pages in order, hiding Account when accounts are off', () => {
    const rows = visibleSettingsPages(settingsSummaries(base, out))
    expect(rows.map((r) => r.title)).toEqual(['Account', 'Daily goal and reminders', 'Lessons and books', 'Sound and speech', 'Display', 'Language', 'Your data', 'Help and about'])
    expect(rows.every((r) => r.summary.length > 0)).toBe(true)
    expect(visibleSettingsPages(settingsSummaries(base, { config: { accounts: false }, status: 'signed-out' })).map((r) => r.id)).toEqual(SETTINGS_PAGES.map((p) => p.id).slice(1))
  })
  it('maps hand-off values to pages and keeps daily-goal working', () => {
    expect(settingsTarget('daily-goal')).toEqual({ page: 'goals', focusId: 'settings-daily-goal' })
    expect(settingsTarget('weekly-goal')?.page).toBe('goals')
    expect(settingsTarget('account')?.page).toBe('account')
    expect(settingsTarget('backup')?.page).toBe('data')
    expect(settingsTarget('help')?.page).toBe('help')
    expect(settingsTarget('nonsense')).toBeNull()
    expect(settingsTarget(null)).toBeNull()
  })
})
