// Builds app/public/help/guides.json, the only thing the in-app Help page reads. No timestamps, so a rerun with unchanged
// content writes an identical file. The shape is parsed by app/src/lib/helpGuides.ts (keep them in step).
import { existsSync, readFileSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { OUT } from './env.mjs'

export const AUDIENCE_LABEL = {
  learner: 'For learners',
  teacher: 'For teachers and group admins',
  both: 'For learners and teachers',
}
export const COMBINED = [
  { id: 'learner-guide', title: 'Learner guide', summary: 'All the learner guides in one printable booklet.', audiences: ['learner', 'both'], for: 'everyone' },
  { id: 'teacher-guide', title: 'Teacher guide', summary: 'Everything a teacher or group admin needs, in one printable booklet.', audiences: ['teacher', 'both'], for: 'teachers' },
]

function previous() {
  try { return JSON.parse(readFileSync(resolve(OUT, 'guides.json'), 'utf8')) } catch { return null }
}

export function buildManifest(boards, results) {
  const prev = previous()
  const prevById = new Map((prev?.guides ?? []).map((g) => [g.id, g]))
  const guides = boards.map((b) => {
    const old = prevById.get(b.id)
    const mp4 = resolve(OUT, `${b.id}.mp4`)
    const hasVideo = !b.mock && existsSync(mp4)
    const seconds = results[b.id]?.seconds || old?.video?.seconds || 0
    return {
      id: b.id,
      title: b.title,
      audience: b.audience,
      audienceLabel: b.audienceLabel ?? AUDIENCE_LABEL[b.audience],
      for: b.for,
      summary: b.summary,
      illustrative: !!b.mock,
      ...(hasVideo ? { video: { src: `/help/${b.id}.mp4`, captions: `/help/${b.id}.vtt`, poster: `/help/${b.id}-poster.jpg`, seconds, bytes: statSync(mp4).size } } : {}),
      pdf: `/help/pdf/${b.id}.pdf`,
      steps: b.steps.map((s, i) => ({ n: i + 1, text: s.caption, ...(s.detail ? { detail: s.detail } : {}) })),
    }
  })
  return {
    version: 1,
    site: 'https://tctrainer.app',
    guides,
    booklets: COMBINED.map((c) => ({ id: c.id, title: c.title, for: c.for, summary: c.summary, pdf: `/help/pdf/${c.id}.pdf` })),
  }
}
