// App language (Settings -> Display -> App language). The interface is English or Traditional Chinese as used in Taiwan
// (zh-TW). The choice is read ONCE, when the app starts, straight from the stored settings: every label module picks its
// words at import time, so components need no changes. Switching the language saves the setting and reloads the app.
//
// How to localise a string:
//   - In lib/labels.ts (preferred, shared words): `export const X = L({ ...English } as const, { ...Chinese })`; the Chinese
//     object must have the same keys (TypeScript checks it). Functions take the same arguments.
//   - In a component, for a one-off string: `tr('Help', '說明')`.
// Chinese copy is AI-written, in Taiwan usage (設定, 影片, 帳號, 登入), and has not been proofread by the owner.
// Lesson content (book words, dialogues, English meanings) is not part of this: it stays as it is in the books.

export type UiLang = 'en' | 'zh-TW'
export const UI_LANGS: { id: UiLang; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'zh-TW', label: '繁體中文（台灣）' },
]

const SETTINGS_KEY = 'tctrainer.settings'

/** The language saved in the settings (English when nothing valid is saved, or storage is unavailable). */
export function storedUiLang(): UiLang {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(SETTINGS_KEY)
    const lang = raw ? (JSON.parse(raw) as { uiLang?: unknown }).uiLang : undefined
    return lang === 'zh-TW' ? 'zh-TW' : 'en'
  } catch {
    return 'en'
  }
}

/** The interface language for this run of the app. */
export const LANG: UiLang = storedUiLang()
export const isZh = LANG === 'zh-TW'

/** One string in both languages: the one for this run. */
export const tr = <T,>(en: T, zh: T): T => (isZh ? zh : en)

/** The same shape as T with plain strings (and functions returning strings) instead of literal types. */
export type Localized<T> = T extends string
  ? string
  : T extends (...a: infer A) => string
    ? (...a: A) => string
    : T extends readonly (infer U)[]
      ? readonly Localized<U>[]
      : T extends object
        ? { readonly [K in keyof T]: Localized<T[K]> }
        : T

/** A labels object in both languages: the one for this run (typed like the English one). */
export function L<T>(en: T, zh: Localized<T>): T {
  return (isZh ? zh : en) as T
}

/** The value for <html lang>. */
export const htmlLang = (): string => (isZh ? 'zh-Hant-TW' : 'en')
