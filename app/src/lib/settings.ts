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
