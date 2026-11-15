// The Help page's list of guides. The generator (guides/, `npm run guides`) writes public/help/guides.json; this file only
// reads it, defensively: a malformed file or entry is dropped rather than breaking the page, and only same-site /help/ paths are used.

export type HelpAudience = 'learner' | 'teacher' | 'both'
/**
 * Who is shown the guide in the app: everyone, or only teachers (admin/super accounts). UI-level only: the PDFs and videos are
 * public static files under /help, so this hides links and rows, it does NOT protect the content from someone who has the URL.
 */
export type HelpFor = 'everyone' | 'teachers'

/** The guide on how to ask for teacher access: the one teacher-related guide everyone may see. */
export const REQUEST_GUIDE_ID = 'request-teacher-access'

export interface HelpVideo { src: string; captions: string; poster: string; seconds: number; bytes: number }
export interface HelpStep { n: number; text: string; detail?: string }
export interface HelpGuide {
  id: string
  title: string
  audience: HelpAudience
  audienceLabel: string
  for: HelpFor
  summary: string
  /** The pictures are drawings, not recordings of the real app. */
  illustrative: boolean
  video?: HelpVideo
  pdf: string
  steps: HelpStep[]
}
export interface HelpBooklet { id: string; title: string; for: HelpFor; summary: string; pdf: string }
export interface HelpManifest { site: string; guides: HelpGuide[]; booklets: HelpBooklet[] }

export const HELP_MANIFEST_URL = '/help/guides.json'
const CACHE_KEY = 'tctrainer.help.v1'

/** The guides come in English and in Mandarin as used in Taiwan (guides/README.md: `npm run guides -- --lang=zh-TW`). */
export type HelpLang = 'en' | 'zh-TW'
/** Each language has its own manifest; the English one keeps its old address. */
export const helpManifestUrl = (lang: HelpLang): string => (lang === 'en' ? HELP_MANIFEST_URL : `/help/guides.${lang}.json`)
const cacheKeyFor = (lang: HelpLang) => (lang === 'en' ? CACHE_KEY : `${CACHE_KEY}.${lang}`)
const LANG_KEY = 'tctrainer.help.lang'
/** The guide language last chosen on the Help page, else the app's own language. */
export function savedHelpLang(appLang: HelpLang): HelpLang {
  try { const v = localStorage.getItem(LANG_KEY); return v === 'en' || v === 'zh-TW' ? v : appLang } catch { return appLang }
}
export function saveHelpLang(lang: HelpLang): void { try { localStorage.setItem(LANG_KEY, lang) } catch { /* storage unavailable */ } }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown, max = 600): string | null => (typeof v === 'string' && v.trim() !== '' && v.length <= max ? v : null)
/** Same-site help files only: no other host, no protocol tricks, no path climbing. */
export const helpPath = (v: unknown): string | null => {
  const s = str(v, 200)
  return s && /^\/help\/[A-Za-z0-9._/-]+$/.test(s) && !s.includes('..') && !s.includes('//') ? s : null
}
const AUDIENCES: HelpAudience[] = ['learner', 'teacher', 'both']
const parseFor = (v: unknown, fallback: HelpFor): HelpFor => (v === 'everyone' || v === 'teachers' ? v : fallback)

/** Guides and booklets a person may see: teachers see everything, everyone else only the `everyone` ones. */
export const visibleTo = <T extends { for: HelpFor }>(items: T[], isTeacher: boolean): T[] => (isTeacher ? items : items.filter((i) => i.for === 'everyone'))

function parseVideo(v: unknown): HelpVideo | undefined {
  if (!isObj(v)) return undefined
  const src = helpPath(v.src), captions = helpPath(v.captions), poster = helpPath(v.poster)
  if (!src || !captions || !poster) return undefined
  const seconds = typeof v.seconds === 'number' && v.seconds > 0 && v.seconds < 3600 ? Math.round(v.seconds) : 0
  const bytes = typeof v.bytes === 'number' && v.bytes >= 0 ? v.bytes : 0
  return { src, captions, poster, seconds, bytes }
}

function parseGuide(v: unknown): HelpGuide | null {
  if (!isObj(v)) return null
  const id = str(v.id, 60), title = str(v.title, 120), summary = str(v.summary), pdf = helpPath(v.pdf)
  const audience = AUDIENCES.find((a) => a === v.audience)
  if (!id || !/^[a-z0-9-]+$/.test(id) || !title || !summary || !pdf || !audience || !Array.isArray(v.steps)) return null
  const steps: HelpStep[] = []
  for (const s of v.steps) {
    if (!isObj(s)) continue
    const text = str(s.text)
    if (!text) continue
    const detail = str(s.detail, 1000)
    steps.push({ n: steps.length + 1, text, ...(detail ? { detail } : {}) })
  }
  if (steps.length === 0) return null
  const video = parseVideo(v.video)
  return {
    id, title, audience, audienceLabel: str(v.audienceLabel, 80) ?? (audience === 'teacher' ? 'For teachers' : audience === 'learner' ? 'For learners' : 'For everyone'),
    // A manifest saved before the field existed: teacher-only guides stay hidden (hide when unsure).
    for: parseFor(v.for, audience === 'teacher' ? 'teachers' : 'everyone'),
    summary, illustrative: v.illustrative === true, ...(video ? { video } : {}), pdf, steps,
  }
}

/** Returns null when the file is not a usable manifest (no usable guide at all). */
export function parseHelpManifest(raw: unknown): HelpManifest | null {
  if (!isObj(raw) || !Array.isArray(raw.guides)) return null
  const guides = raw.guides.map(parseGuide).filter((g): g is HelpGuide => g !== null)
  if (guides.length === 0) return null
  const booklets: HelpBooklet[] = []
  for (const b of Array.isArray(raw.booklets) ? raw.booklets : []) {
    if (!isObj(b)) continue
    const id = str(b.id, 60), title = str(b.title, 120), summary = str(b.summary), pdf = helpPath(b.pdf)
    if (id && title && summary && pdf) booklets.push({ id, title, for: parseFor(b.for, /teacher/.test(id) ? 'teachers' : 'everyone'), summary, pdf })
  }
  return { site: str(raw.site, 100) ?? 'https://tctrainer.app', guides, booklets }
}

/** "1 min 20 s", "45 s"; empty when unknown. */
export function formatDuration(seconds: number): string {
  if (!(seconds > 0)) return ''
  const m = Math.floor(seconds / 60), s = Math.round(seconds % 60)
  if (m === 0) return `${s} s`
  return s === 0 ? `${m} min` : `${m} min ${s} s`
}

/** Fetches the manifest; the last good copy is kept so the text steps still show offline. */
export async function loadHelpManifest(fetchFn: typeof fetch = fetch, lang: HelpLang = 'en'): Promise<{ manifest: HelpManifest; cached: boolean } | null> {
  const CACHE_KEY = cacheKeyFor(lang)
  try {
    const res = await fetchFn(helpManifestUrl(lang), { cache: 'no-cache' })
    if (res.ok) {
      const manifest = parseHelpManifest(await res.json())
      if (manifest) {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(manifest)) } catch { /* storage unavailable */ }
        return { manifest, cached: false }
      }
    }
  } catch { /* offline: fall through to the saved copy */ }
  try {
    const saved = parseHelpManifest(JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null'))
    if (saved) return { manifest: saved, cached: true }
  } catch { /* nothing saved */ }
  return null
}

// "Help" on the welcome screen: that screen has no way to switch the app's view, so it leaves a note for the app to open Help.
const WANT_KEY = 'tctrainer.openHelp'
export function requestHelp(): void { try { sessionStorage.setItem(WANT_KEY, '1') } catch { /* ignore */ } }
export function takeHelpRequest(): boolean {
  try { const v = sessionStorage.getItem(WANT_KEY) === '1'; sessionStorage.removeItem(WANT_KEY); return v } catch { return false }
}
