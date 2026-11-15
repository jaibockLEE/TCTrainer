import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatDuration, helpPath, loadHelpManifest, parseHelpManifest, requestHelp, takeHelpRequest, visibleTo } from './helpGuides'

const memStorage = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
const guide = (o: Record<string, unknown> = {}) => ({
  id: 'first-lesson', title: 'Your first lesson', audience: 'learner', audienceLabel: 'For learners', summary: 'Listen and tap.',
  illustrative: false, pdf: '/help/pdf/first-lesson.pdf',
  video: { src: '/help/first-lesson.mp4', captions: '/help/first-lesson.vtt', poster: '/help/first-lesson-poster.jpg', seconds: 80, bytes: 2000000 },
  steps: [{ n: 1, text: 'Tap Start.', detail: 'It is red.' }, { n: 2, text: 'Tap Continue.' }],
  ...o,
})
const manifest = (guides: unknown[] = [guide()], extra: Record<string, unknown> = {}) => ({
  version: 1, site: 'https://tctrainer.app', guides, booklets: [{ id: 'learner-guide', title: 'Learner guide', summary: 'All.', pdf: '/help/pdf/learner-guide.pdf' }], ...extra,
})

describe('parseHelpManifest', () => {
  it('reads a good manifest', () => {
    const m = parseHelpManifest(manifest())
    expect(m?.guides).toHaveLength(1)
    expect(m?.guides[0]).toMatchObject({ id: 'first-lesson', audience: 'learner', illustrative: false })
    expect(m?.guides[0].video?.captions).toBe('/help/first-lesson.vtt')
    expect(m?.guides[0].steps.map((s) => s.n)).toEqual([1, 2])
    expect(m?.booklets[0].pdf).toBe('/help/pdf/learner-guide.pdf')
  })
  it.each([null, undefined, 'x', 5, [], {}, { guides: 'no' }, { guides: [] }])('rejects %j', (v) => expect(parseHelpManifest(v)).toBeNull())
  it('drops bad guides but keeps good ones', () => {
    const m = parseHelpManifest(manifest([guide(), guide({ id: 'Bad Id' }), guide({ title: '' }), guide({ steps: [] }), guide({ audience: 'x' }), 7, guide({ id: 'second' })]))
    expect(m?.guides.map((g) => g.id)).toEqual(['first-lesson', 'second'])
  })
  it('drops steps with no text and renumbers', () => {
    const m = parseHelpManifest(manifest([guide({ steps: [{ text: 'A' }, { text: '' }, { text: 'B' }] })]))
    expect(m?.guides[0].steps).toEqual([{ n: 1, text: 'A' }, { n: 2, text: 'B' }])
  })
  it('ignores a video whose paths leave /help/ (the guide stays, text only)', () => {
    const m = parseHelpManifest(manifest([guide({ video: { src: 'https://evil.example/x.mp4', captions: '/help/a.vtt', poster: '/help/a.jpg', seconds: 5, bytes: 1 } })]))
    expect(m?.guides[0].video).toBeUndefined()
  })
  it('a guide with no PDF path is dropped', () => expect(parseHelpManifest(manifest([guide({ pdf: '/elsewhere/x.pdf' })]))).toBeNull())
  it('guides without a video are fine (illustrated guides)', () => {
    const m = parseHelpManifest(manifest([guide({ video: undefined, illustrative: true })]))
    expect(m?.guides[0].video).toBeUndefined()
    expect(m?.guides[0].illustrative).toBe(true)
  })
})

describe('who sees a guide (for: everyone | teachers)', () => {
  it('reads the field and falls back to the audience when it is missing or invalid', () => {
    const m = parseHelpManifest(manifest([
      guide({ id: 'a', for: 'teachers' }), guide({ id: 'b', for: 'everyone', audience: 'teacher' }),
      guide({ id: 'c', audience: 'teacher' }), guide({ id: 'd', audience: 'both', for: 'nope' }), guide({ id: 'e' }),
    ]))
    expect(m?.guides.map((g) => g.for)).toEqual(['teachers', 'everyone', 'teachers', 'everyone', 'everyone'])
  })
  it('booklets: a missing field hides only the teacher booklet', () => {
    const m = parseHelpManifest(manifest([guide()], { booklets: [
      { id: 'learner-guide', title: 'L', summary: 'x', pdf: '/help/pdf/l.pdf' }, { id: 'teacher-guide', title: 'T', summary: 'x', pdf: '/help/pdf/t.pdf' },
      { id: 'other', title: 'O', summary: 'x', pdf: '/help/pdf/o.pdf', for: 'teachers' },
    ] }))
    expect(m?.booklets.map((b) => b.for)).toEqual(['everyone', 'teachers', 'teachers'])
  })
  it('visibleTo: teachers see all, everyone else only the everyone items', () => {
    const items = [{ id: 1, for: 'everyone' as const }, { id: 2, for: 'teachers' as const }, { id: 3, for: 'everyone' as const }]
    expect(visibleTo(items, true).map((i) => i.id)).toEqual([1, 2, 3])
    expect(visibleTo(items, false).map((i) => i.id)).toEqual([1, 3])
  })
})

describe('helpPath', () => {
  it.each(['/help/a.mp4', '/help/pdf/x-y_1.pdf'])('accepts %s', (p) => expect(helpPath(p)).toBe(p))
  it.each(['help/a.mp4', '//evil/help/a', 'https://x/help/a', '/help/../x', '/help//a', '/other/a.mp4', '/help/a b', 3, null])('rejects %j', (p) => expect(helpPath(p)).toBeNull())
})

describe('formatDuration', () => {
  it.each([[0, ''], [45, '45 s'], [60, '1 min'], [80, '1 min 20 s']])('%s -> %s', (s, out) => expect(formatDuration(s)).toBe(out))
})

describe('loadHelpManifest', () => {
  beforeEach(() => { vi.stubGlobal('localStorage', memStorage()) })
  afterEach(() => { vi.unstubAllGlobals() })
  const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })) as unknown as typeof fetch
  it('loads and remembers the list', async () => {
    const r = await loadHelpManifest(ok(manifest()))
    expect(r?.cached).toBe(false)
    expect(localStorage.getItem('tctrainer.help.v1')).toContain('first-lesson')
  })
  it('offline: serves the remembered list', async () => {
    await loadHelpManifest(ok(manifest()))
    const r = await loadHelpManifest((async () => { throw new TypeError('offline') }) as typeof fetch)
    expect(r?.cached).toBe(true)
    expect(r?.manifest.guides[0].id).toBe('first-lesson')
  })
  it('a broken file falls back to the remembered list, or null', async () => {
    expect(await loadHelpManifest(ok({ nope: 1 }))).toBeNull()
    await loadHelpManifest(ok(manifest()))
    expect((await loadHelpManifest(ok({ nope: 1 })))?.cached).toBe(true)
  })
  it('a 404 is null with nothing saved', async () => {
    expect(await loadHelpManifest((async () => new Response('x', { status: 404 })) as typeof fetch)).toBeNull()
  })
})

describe('help request flag', () => {
  beforeEach(() => { vi.stubGlobal('sessionStorage', memStorage()) })
  afterEach(() => { vi.unstubAllGlobals() })
  it('is read once', () => {
    expect(takeHelpRequest()).toBe(false)
    requestHelp()
    expect(takeHelpRequest()).toBe(true)
    expect(takeHelpRequest()).toBe(false)
  })
})

describe('guide language', () => {
  it('has one manifest per language, English at its old address', async () => {
    const { helpManifestUrl } = await import('./helpGuides')
    expect(helpManifestUrl('en')).toBe('/help/guides.json')
    expect(helpManifestUrl('zh-TW')).toBe('/help/guides.zh-TW.json')
  })
  it('remembers the chosen language, else follows the app', async () => {
    const { saveHelpLang, savedHelpLang } = await import('./helpGuides')
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
    expect(savedHelpLang('zh-TW')).toBe('zh-TW')
    saveHelpLang('en')
    expect(savedHelpLang('zh-TW')).toBe('en')
    vi.unstubAllGlobals()
  })
  it('loads and caches each language separately', async () => {
    const urls: string[] = []
    const fetchFn = (async (u: string) => { urls.push(u); return new Response(JSON.stringify({ guides: [{ id: 'a', title: 'T', audience: 'learner', summary: 'S', pdf: '/help/zh-TW/pdf/a.pdf', steps: [{ text: '點一下' }] }], booklets: [] })) }) as unknown as typeof fetch
    const r = await loadHelpManifest(fetchFn, 'zh-TW')
    expect(urls).toEqual(['/help/guides.zh-TW.json'])
    expect(r?.manifest.guides[0].pdf).toBe('/help/zh-TW/pdf/a.pdf')
  })
})
