// Validates every public/lessons/<book>-<lesson>.json and writes public/lessons/index.json.
// Checks beyond the structural validator: wordIds exist in words.json, audio
// tracks exist on disk with the declared size, file name matches the lesson id, word-order
// free groups match lesson-overrides/word-order.json.
// Zero lessons is fine (writes an empty index). Exits 1 with all errors listed.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pub = resolve(root, 'public')
const dir = resolve(pub, 'lessons')
const { validateLesson } = await import(pathToFileURL(resolve(root, 'src/lib/lesson/validate.ts')).href)
const { estimateSteps } = await import(pathToFileURL(resolve(root, 'src/lib/lesson/estimate.ts')).href)
const allWords = JSON.parse(readFileSync(resolve(root, 'src/data/words.json'), 'utf8'))
const wordIds = new Set(allWords.map((w) => w.id))

const errors = []
const index = []
const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.json$/.test(f) && f !== 'index.json').sort() : []

/** Every wordId / wordIds value anywhere in the lesson. */
function collectWordIds(x, out = []) {
  if (Array.isArray(x)) x.forEach((v) => collectWordIds(v, out))
  else if (x && typeof x === 'object') {
    for (const [k, v] of Object.entries(x)) {
      if (k === 'wordId' && typeof v === 'string') out.push(v)
      else if (k === 'wordIds' && Array.isArray(v)) out.push(...v.filter((s) => typeof s === 'string'))
      else collectWordIds(v, out)
    }
  }
  return out
}

for (const file of files) {
  const fail = (msg) => errors.push(`${file}: ${msg}`)
  let data
  try { data = JSON.parse(readFileSync(resolve(dir, file), 'utf8')) } catch (e) { fail(`not valid JSON (${e.message})`); continue }
  const result = validateLesson(data)
  if (!result.ok) { result.errors.forEach(fail); continue }
  const lesson = result.lesson
  if (file !== `${lesson.id}.json`) fail(`file name must be ${lesson.id}.json`)
  for (const id of new Set(collectWordIds(lesson))) if (!wordIds.has(id)) fail(`unknown wordId "${id}"`)

  let audioBytes = 0
  const tracks = Object.entries(lesson.audio?.tracks ?? {})
  for (const [name, t] of tracks) {
    const path = resolve(pub, t.src)
    if (!t.src.startsWith('lessons/audio/') || !t.src.endsWith('.mp3')) fail(`audio.tracks.${name}.src must be lessons/audio/*.mp3`)
    else if (!existsSync(path)) fail(`audio.tracks.${name}: file ${t.src} not found`)
    else {
      const size = statSync(path).size
      if (size !== t.bytes) fail(`audio.tracks.${name}: declared ${t.bytes} bytes but ${t.src} is ${size}`)
      audioBytes += size
    }
  }

  // "~N steps": the questions in a first run, from the planner's own rules (src/lib/lesson/estimate.ts; a unit test checks it against buildPlan).
  const lines = (lesson.dialogues ?? []).reduce((n, d) => n + d.lines.length, 0)
  const steps = estimateSteps({ words: allWords.filter((w) => w.book === lesson.book && w.lesson === lesson.lesson), lines, authored: lesson.steps?.length ?? 0, cap: lesson.generate?.maxExercises })
  index.push({
    id: lesson.id, book: lesson.book, lesson: lesson.lesson, title: lesson.title,
    // Size as the LF file the deployed (Linux) build serves; Windows checkouts are CRLF.
    bytes: Buffer.byteLength(readFileSync(resolve(dir, file), 'utf8').replace(/\r\n/g, '\n'), 'utf8'), audioBytes, hasAudio: tracks.length > 0, steps,
  })
}

// Word-order free groups must match the decisions in lesson-overrides/word-order.json (scripts/word-order-free.mjs apply).
{
  const { checkFree, loadDecisions } = await import(pathToFileURL(resolve(root, 'scripts/word-order-free.mjs')).href)
  const lessons = new Map(files.flatMap((f) => { try { const l = JSON.parse(readFileSync(resolve(dir, f), 'utf8')); return l?.id ? [[l.id, l]] : [] } catch { return [] } }))
  errors.push(...checkFree(lessons, loadDecisions()))
}

if (errors.length) {
  console.error(`Lesson build failed (${errors.length} error${errors.length === 1 ? '' : 's'}):`)
  for (const e of errors) console.error('  ' + e)
  process.exit(1)
}
index.sort((a, b) => a.book - b.book || a.lesson - b.lesson)
mkdirSync(dir, { recursive: true })
writeFileSync(resolve(dir, 'index.json'), JSON.stringify(index) + '\n')
console.log(`Lessons: ${index.length} valid (${index.filter((l) => l.hasAudio).length} with audio)`)
