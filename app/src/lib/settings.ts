import { useSyncExternalStore } from 'react'
import type { Strictness } from './tones/classify'

export type Reading = 'pinyin' | 'zhuyin' | 'both'

export interface Settings {
  reading: Reading
  toneColors: boolean
  newPerDay: number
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
  /** Short sounds for right/wrong answers and lesson events. */
  soundEffects: boolean
  /** Show XP, levels and the XP bar (on by default; off hides all XP UI). */
  showXp: boolean
}

const KEY = 'tctrainer.settings'
const DEFAULTS: Settings = {
  reading: 'pinyin',
  toneColors: true,
  newPerDay: 10,
  activeLessons: ['1-1'],
  autoplay: true,
  voiceURI: null,
  toneStrictness: 'normal',
  dailyGoal: null,
  notifications: false,
  reminderTime: '12:00',
  notifyAsked: false,
  lessonHearts: true,
  soundEffects: true,
  showXp: true,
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

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch }
  try { localStorage.setItem(KEY, JSON.stringify(current)) } catch { /* ignore */ }
  listeners.forEach((l) => l())
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l) },
    () => current,
  )
}
