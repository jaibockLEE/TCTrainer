import { useSyncExternalStore } from 'react'
import type { SyncPrefs } from '@shared/merge'
import { isIosStandalone } from './platform'
import { applyMerged, localPrefs, stampChanges } from './prefs'
import { DEFAULT_SESSION_SIZE } from './sessionSize'
import type { Strictness } from './tones/classify'

export type Reading = 'pinyin' | 'zhuyin' | 'both'

export interface Settings {
  reading: Reading
  toneColors: boolean
  newPerDay: number
  /** Questions per practice session (lib/sessionSize.ts): 10, 20, 30, 50, or 0 for All. */
  sessionSize: number
  /** Lessons the student has chosen to study, as "book-lesson". */
  activeLessons: string[]
  autoplay: boolean
  voiceURI: string | null
  toneStrictness: Strictness
  /** Answers per day the student committed to (null until they choose). */
  dailyGoal: number | null
  /** Daily reminder and weekly progress notifications (off until the student turns them on). */
  notifications: boolean
  /** Local time for the daily reminder, "HH:MM". */
  reminderTime: string
  /** Whether the installed app has offered notifications yet. */
  notifyAsked: boolean
  /** Guided lessons: 5 hearts per run (off: no hearts, no bonus XP). */
  lessonHearts: boolean
  /** Guided lessons: include handwriting practice (guided outline, about 4 characters per run). Off: no write steps. */
  writeInLessons: boolean
  /** Short sounds for right/wrong answers and lesson events. */
  soundEffects: boolean
  /** Guided lessons: say the word or sentence aloud after a correct answer. */
  speakCorrect: boolean
  /** Standalone Speaking exercise: add full dialogue lines (from the ticked lessons) after the word cards. */
  speakSentences: boolean
  /** Show XP, levels and the XP bar (on by default; off hides all XP UI). */
  showXp: boolean
  /** XP the student chose to aim for each week (null until chosen). Never changed by the app. */
  weeklyXpGoal: number | null
  /** Show the weekly goal card (on by default). */
  showWeekly: boolean
  /** weekStart (local Monday) of the week the student tapped "Not now" on the goal prompt. */
  weeklyPromptDismissed: string | null
  /** Show mastery (learning evidence, not points): lesson percent, word levels, Progress section. Independent of showXp. */
  showMastery: boolean
  /** Number keys (1, 2, 3...) answer questions and flashcards. On by default; off for speech-input and one-handed users (WCAG 2.1.4). */
  digitShortcuts: boolean
  /** Let other apps' audio (music, podcasts) keep playing while this app makes sound. Follows the iPhone silent switch. */
  mixAudio: boolean
  /** Check spoken words with the browser's speech recognition. Off by default in an iPhone home-screen app, where it plays a system sound. */
  voiceWordCheck: boolean
  /** Interface language (lib/i18n.ts): read when the app starts, so changing it reloads the app. */
  uiLang: 'en' | 'zh-TW'
  /**
   * Account sync bookkeeping for the preferences that follow the learner (lesson ticks, daily and weekly goal, new
   * words per day, questions per session, writing practice): when each was last changed. Written by updateSettings, never by the UI.
   */
  syncPrefs?: SyncPrefs
}

const KEY = 'tctrainer.settings'
const DEFAULTS: Settings = {
  reading: 'pinyin',
  toneColors: true,
  newPerDay: 10,
  sessionSize: DEFAULT_SESSION_SIZE,
  activeLessons: ['1-1'],
  autoplay: true,
  voiceURI: null,
  toneStrictness: 'normal',
  dailyGoal: null,
  notifications: false,
  reminderTime: '12:00',
  notifyAsked: false,
  lessonHearts: true,
  writeInLessons: true,
  soundEffects: true,
  speakCorrect: true,
  uiLang: 'en',
  speakSentences: true,
  showXp: true,
  weeklyXpGoal: null,
  showWeekly: true,
  weeklyPromptDismissed: null,
  showMastery: true,
  mixAudio: true,
  digitShortcuts: true,
  voiceWordCheck: !isIosStandalone(),
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) }
  } catch { /* storage unavailable: use defaults */ }
  return DEFAULTS
}

let current = load()
const listeners = new Set<() => void>()

export function getSettings(): Settings {
  return current
}

/** Calls `fn` after every settings change. Returns an unsubscribe function. */
export function subscribeSettings(fn: () => void): () => void {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function updateSettings(patch: Partial<Settings>) {
  const next = { ...current, ...patch }
  // A change to the lesson ticks or a synced setting is stamped (last writer wins across devices) and announced to sync.
  const stamped = 'syncPrefs' in patch ? undefined : stampChanges(current, next, Date.now())
  if (stamped) next.syncPrefs = stamped
  current = next
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* ignore */ }
  listeners.forEach((l) => l())
  if (stamped) prefsListeners.forEach((l) => l())
}

const prefsListeners = new Set<() => void>()

/** What this device offers the account: its lesson ticks and synced settings with their change times (undefined: nothing). */
export function getLocalPrefs(): SyncPrefs | undefined {
  return localPrefs(current, { activeLessons: DEFAULTS.activeLessons, values: DEFAULTS as unknown as Record<string, number | boolean | null> })
}

/** Calls `fn` after the learner changed a synced preference here (not after sync applied one). */
export function subscribePrefsChanged(fn: () => void): () => void {
  prefsListeners.add(fn)
  return () => { prefsListeners.delete(fn) }
}

/** Clears the lesson ticks and their stamps (when this device starts fresh for another account). Other settings stay. */
export function resetSyncedPrefs(): void {
  current = { ...current, activeLessons: DEFAULTS.activeLessons, syncPrefs: undefined }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* ignore */ }
  listeners.forEach((l) => l())
}

/** Folds the merged account preferences into the settings. Device-specific settings are never touched; sync is not told. */
export function applySyncedPrefs(merged: SyncPrefs | undefined): void {
  const patch = applyMerged(current, merged)
  current = { ...current, ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* ignore */ }
  listeners.forEach((l) => l())
}

/** Sets (or clears, with null) the weekly XP goal. Only the student calls this; the app never changes it. */
export function setWeeklyGoal(xp: number | null) {
  const ok = typeof xp === 'number' && Number.isFinite(xp) && xp > 0
  updateSettings({ weeklyXpGoal: ok ? Math.round(xp) : null })
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => current,
  )
}
