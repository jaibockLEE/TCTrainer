import { afterEach, describe, expect, it, vi } from 'vitest'
import { L, LANG, storedUiLang, tr } from './i18n'

describe('i18n', () => {
  afterEach(() => { vi.unstubAllGlobals() })
  const withStorage = (value: string | null) => vi.stubGlobal('localStorage', { getItem: () => value })

  it('reads the saved language, English for anything else', () => {
    withStorage(JSON.stringify({ uiLang: 'zh-TW' }))
    expect(storedUiLang()).toBe('zh-TW')
    withStorage(JSON.stringify({ uiLang: 'fr' }))
    expect(storedUiLang()).toBe('en')
    withStorage('not json')
    expect(storedUiLang()).toBe('en')
    withStorage(null)
    expect(storedUiLang()).toBe('en')
  })
  it('picks the English words in an English run (the test default)', () => {
    expect(LANG).toBe('en')
    expect(tr('Help', '說明')).toBe('Help')
    expect(L({ a: 'Study', f: (n: number) => `${n} words` }, { a: '學習', f: (n: number) => `${n} 個字` }).f(2)).toBe('2 words')
  })
  it('a Chinese run gets Chinese labels everywhere they exist', async () => {
    withStorage(JSON.stringify({ uiLang: 'zh-TW' }))
    vi.resetModules()
    const labels = await import('./labels')
    expect(labels.TABS.study).toBe('學習')
    expect(labels.STUDY_TABS.today).toBe('今天')
    expect(labels.dueLabel(3)).toBe('複習 3 個到期單字')
    expect(labels.CAMERA.chosen(2)).toBe('已選 2 個字')
    expect(labels.settingsTitle('display')).toBe('顯示')
    expect(labels.settingsTitle('language')).toBe('語言')
    // Every string in the Chinese labels is non-empty (nothing was left blank).
    const walk = (v: unknown): string[] => typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(walk) : []
    for (const k of ['TABS', 'CAMERA', 'HANDWRITING', 'TOOLS', 'TERMS', 'READ_OUT', 'BUTTONS', 'HELP', 'WEEKLY', 'TEACHER', 'SKILL_DRILLS'] as const) {
      expect(walk(labels[k]).every((s) => s.trim().length > 0)).toBe(true)
    }
    vi.resetModules()
  })
})
