// Builds app/public/help/guides.json, the only thing the in-app Help page reads. No timestamps, so a rerun with unchanged
// content writes an identical file. The shape is parsed by app/src/lib/helpGuides.ts (keep them in step).
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { outFor, TEXT } from './lang.mjs'

export const AUDIENCE_LABEL = TEXT.en.audience
/** The two printable booklets; their titles and summaries per language are in lang.mjs TEXT. */
export const COMBINED = [
  { id: 'learner-guide', audiences: ['learner', 'both'], for: 'everyone' },
  { id: 'teacher-guide', audiences: ['teacher', 'both'], for: 'teachers' },
].map((c) => ({ ...c, ...TEXT.en.booklets[c.id] }))
export const booklet = (c, lang) => ({ ...c, ...TEXT[lang].booklets[c.id] })

function previous(lang) {
  try { return JSON.parse(readFileSync(outFor(lang).manifest, 'utf8')) } catch { return null }
}

/** `boards` are already localized (lang.mjs localize). */
export function buildManifest(boards, results, lang = 'en') {
  const dirs = outFor(lang)
  const prev = previous(lang)
  const prevById = new Map((prev?.guides ?? []).map((g) => [g.id, g]))
  const guides = boards.map((b) => {
    const old = prevById.get(b.id)
    const mp4 = resolve(dirs.out, `${b.id}.mp4`)
    const hasVideo = !b.mock && existsSync(mp4)
    const seconds = results[b.id]?.seconds || old?.video?.seconds || 0
    return {
      id: b.id,
      title: b.title,
      audience: b.audience,
      audienceLabel: b.audienceLabel ?? TEXT[lang].audience[b.audience],
      for: b.for,
      summary: b.summary,
      illustrative: !!b.mock,
      ...(hasVideo ? { video: { src: dirs.path(`${b.id}.mp4`), captions: dirs.path(`${b.id}.vtt`), poster: dirs.path(`${b.id}-poster.jpg`), seconds, bytes: statSync(mp4).size } } : {}),
      pdf: dirs.path(`pdf/${b.id}.pdf`),
      steps: b.steps.map((s, i) => ({ n: i + 1, text: s.caption, ...(s.detail ? { detail: s.detail } : {}) })),
    }
  })
  return {
    version: 1,
    lang,
    site: 'https://tctrainer.app',
    guides,
    booklets: COMBINED.map((c0) => { const c = booklet(c0, lang); return { id: c.id, title: c.title, for: c.for, summary: c.summary, pdf: dirs.path(`pdf/${c.id}.pdf`) } }),
  }
}
