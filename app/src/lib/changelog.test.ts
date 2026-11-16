import { describe, expect, it, vi } from 'vitest'
import raw from '../data/changelog.json'
import { changelogProblems, entryText, formatChangelogDate, isIsoDate, loadChangelog, CHANGELOG_VISIBLE } from './changelog'

describe('the shipped changelog', () => {
  it('is valid: real dates, newest first, no empty titles or items', () => {
    expect(changelogProblems(raw)).toEqual([])
  })
  it('shows ten entries before "Show older"', () => {
    expect(raw.length).toBeGreaterThan(0)
    expect(CHANGELOG_VISIBLE).toBe(10)
  })
  it('keeps each item short and in plain words', () => {
    for (const e of raw) for (const t of e.items) {
      expect(t.length, t).toBeLessThanOrEqual(170)
      expect(t, t).not.toMatch(/service worker|Cloudflare|\bD1\b|\bAPI\b|Dexie|PWA|e2e|migration/i)
    }
  })
})

describe('changelogProblems', () => {
  const ok = { date: '2026-01-02', title: 'T', items: ['x'] }
  it('accepts a valid list', () => expect(changelogProblems([ok, { ...ok, date: '2026-01-02' }, { ...ok, date: '2025-12-31' }])).toEqual([]))
  it('rejects non-lists and empty lists', () => {
    expect(changelogProblems({})).not.toEqual([])
    expect(changelogProblems([])).not.toEqual([])
  })
  it('rejects bad or impossible dates', () => {
    expect(changelogProblems([{ ...ok, date: '2026-13-01' }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, date: '2026-02-30' }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, date: '5 Nov 2026' }])).not.toEqual([])
  })
  it('rejects wrong order', () => expect(changelogProblems([{ ...ok, date: '2026-01-01' }, { ...ok, date: '2026-01-02' }])).not.toEqual([]))
  it('rejects empty titles, no items and blank items', () => {
    expect(changelogProblems([{ ...ok, title: ' ' }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, items: [] }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, items: ['a', '  '] }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, items: [3] }])).not.toEqual([])
  })
})

describe('the Chinese wording (optional "zh" on an entry)', () => {
  const ok = { date: '2026-01-02', title: 'T', items: ['x', 'y'] }
  it('the ten newest shipped entries have it, written in Chinese, short and plain', () => {
    const newest = (raw as { title: string; items: string[]; zh?: { title: string; items: string[] } }[]).slice(0, CHANGELOG_VISIBLE)
    for (const e of newest) {
      expect(e.zh, e.title).toBeDefined()
      expect(e.zh!.items.length, e.title).toBe(e.items.length)
      for (const t of [e.zh!.title, ...e.zh!.items]) {
        expect(t, t).toMatch(/[一-鿿]/)
        expect(t.length, t).toBeLessThanOrEqual(170)
        expect(t, t).not.toMatch(/service worker|Cloudflare|\bD1\b|\bAPI\b|Dexie|PWA|e2e|migration/i)
      }
    }
  })
  it('is validated when present: an object with a title and as many non-empty items as the English', () => {
    expect(changelogProblems([{ ...ok, zh: { title: '標題', items: ['一', '二'] } }])).toEqual([])
    expect(changelogProblems([{ ...ok, zh: 'no' }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, zh: { title: ' ', items: ['一', '二'] } }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, zh: { title: '標題', items: [] } }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, zh: { title: '標題', items: ['一', ' '] } }])).not.toEqual([])
    expect(changelogProblems([{ ...ok, zh: { title: '標題', items: ['一'] } }])).not.toEqual([])
  })
  it('entryText shows the Chinese only in a Chinese run and falls back to English', () => {
    const zh = { title: '標題', items: ['一', '二'] }
    expect(entryText({ ...ok, zh }, true)).toEqual(zh)
    expect(entryText({ ...ok, zh }, false)).toEqual({ title: 'T', items: ['x', 'y'] })
    expect(entryText(ok, true)).toEqual({ title: 'T', items: ['x', 'y'] })
    expect(entryText({ ...ok, zh })).toEqual({ title: 'T', items: ['x', 'y'] }) // the test run is English
  })
  it('a Chinese run writes the dates in Chinese', async () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ uiLang: 'zh-TW' }) })
    vi.resetModules()
    const m = await import('./changelog')
    expect(m.formatChangelogDate('2026-11-05')).toBe('2026年11月5日')
    expect(m.formatChangelogDate('soon')).toBe('soon')
    expect(m.entryText(m.changelog[0]).title).toBe((raw[0] as { zh?: { title: string } }).zh?.title)
    vi.unstubAllGlobals()
    vi.resetModules()
  })
})

describe('loadChangelog', () => {
  it('keeps valid entries and drops broken ones', () => {
    const good = { date: '2026-01-02', title: 'T', items: ['x'] }
    expect(loadChangelog([good, { date: 'bad', title: 'T', items: ['x'] }, null, 5])).toEqual([good])
  })
  it('returns an empty list for non-lists', () => expect(loadChangelog('nope')).toEqual([]))
  it('loads the shipped data completely', () => expect(loadChangelog().length).toBe(raw.length))
})

describe('dates', () => {
  it('formats in fixed English', () => expect(formatChangelogDate('2026-11-05')).toBe('5 November 2026'))
  it('leaves unparseable text alone', () => expect(formatChangelogDate('soon')).toBe('soon'))
  it('checks calendar dates', () => { expect(isIsoDate('2024-02-29')).toBe(true); expect(isIsoDate('2025-02-29')).toBe(false) })
})
