// Word-order "free" groups: which sentences accept their coordinated items in another order ("我哥哥和我" = "我和我哥哥").
// The decisions (swappable with item ranges, or fixed, each with a reason) live in lesson-overrides/word-order.json, so
// regenerating a lesson with the Python pipeline keeps them: run `apply` after lesson-draft.py / lesson-audio.py.
//
//   node app/scripts/word-order-free.mjs candidates   sentences that may hold a list, with proposed item ranges (JSON on
//                                                      stdout); asked ones without a decision are marked "undecided"
//   node app/scripts/word-order-free.mjs apply        writes each decision's groups into public/lessons/<id>.json (`free`
//                                                      on the line or grammar example) and removes groups no decision asks for
//   node app/scripts/word-order-free.mjs report       writes research/word-order-swaps.md (the owner's review page)
//
// build-lessons.mjs (run by `npm run check`) calls checkFree(): the committed lessons must match the decisions exactly.
// Format of a sentence's groups in the lesson JSON (types.ts FreeGroup): [{ items: [[start, end], ...] }], seg index ranges
// over its segs, start inclusive, end exclusive. A decision adds `text` (each item's hanzi) as a guard: if a regenerated
// line's segs moved, the check fails instead of swapping the wrong words. Decision keys: "<lesson>:<lineId>" for dialogue
// lines, "<lesson>:<grammarId>#<exampleIndex>" for grammar examples with their own segs.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const lessonsDir = resolve(appRoot, 'public/lessons')
export const DECISIONS = resolve(appRoot, 'scripts/lesson-overrides/word-order.json')
const REPORT = resolve(appRoot, '../research/word-order-swaps.md')
const { freeProblems } = await import(pathToFileURL(resolve(appRoot, 'src/lib/lesson/freeOrder.ts')).href)

/** Words that can join coordinated items (也 joins only when it repeats, "X也…，Y也…"; judged by hand). */
export const LIST_WORDS = ['和', '跟', '、', '還是', '還有', '或是', '或者', '與', '及', '也']
const LIST_RE = new RegExp(LIST_WORDS.join('|'))
const PUNCT_RE = /^[，,。.？?！!、；;：:「」『』“”"‘’'（）()…⋯—─－\-～~·‧《》〈〉【】\s]+$/
const COORD = new Set(['和', '跟', '與', '及', '以及', '或是', '或者', '還是', '還有'])
/** generate.ts MAX_TILES: a sentence with more word tiles is never a word-order question. */
const MAX_TILES = 12

/** Parses lesson JSON keeping every number's source text, so re-writing it changes nothing but the edited keys. */
const parseKeep = (text) => JSON.parse(text, (_k, v, ctx) => (typeof v === 'number' ? JSON.rawJSON(ctx.source) : v))
const readLF = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

export function lessonFiles(dir = lessonsDir) {
  return existsSync(dir) ? readdirSync(dir).filter((f) => /^\d+-\d+\.json$/.test(f))
    .sort((a, b) => { const [x, y] = a.split(/[-.]/).map(Number); const [p, q] = b.split(/[-.]/).map(Number); return x - p || y - q }) : []
}

export function loadDecisions(path = DECISIONS) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).lines ?? {} : {}
}

const segText = (segs, [a, b]) => segs.slice(a, b).map((s) => s.h).join('')
const isWord = (s) => s.h.trim() !== '' && !PUNCT_RE.test(s.h)

/**
 * Every sentence that can hold free groups, with its decision key: dialogue lines ("<lesson>:<lineId>") and grammar
 * examples with their own segs ("<lesson>:<grammarId>#<index>"; an example without segs uses its line's groups).
 */
export function sentences(lesson) {
  const out = []
  for (const d of lesson.dialogues) for (const l of d.lines) out.push({ key: `${lesson.id}:${l.id}`, obj: l, practice: l.practice !== false })
  for (const g of lesson.grammar ?? []) g.examples.forEach((e, i) => { if (e.segs) out.push({ key: `${lesson.id}:${g.id}#${i}`, obj: e, practice: true, example: i }) })
  return out
}

/** Word tiles of a word-order question (generate.ts sentenceTiles: a space between two words joins them into one tile). */
const wordTiles = (segs) => segs.filter(isWord).length - segs.filter((s, i) => s.h.trim() === '' && i > 0 && segs[i + 1] && isWord(segs[i - 1]) && isWord(segs[i + 1])).length

/**
 * The candidates: practice dialogue lines with segs that contain a list word, and the first example of each grammar note
 * (the only one made into a word-order question) when it has its own segs and a list word. `asked`: it becomes a
 * word-order question (2-12 word tiles); the others are never asked, so they need no decision.
 */
export function candidateLines(lesson) {
  return sentences(lesson).filter((x) => x.practice && x.obj.segs?.length && (x.example ?? 0) === 0 && LIST_RE.test(x.obj.hanzi))
    .map((x) => ({ ...x, asked: wordTiles(x.obj.segs) >= 2 && wordTiles(x.obj.segs) <= MAX_TILES }))
}

/** A first guess at the items: the word chunks on both sides of each 、 / conjunction, chained along a list. For review only. */
export function proposeGroups(segs) {
  const groups = []
  let cur = null
  for (let i = 1; i < segs.length - 1; i++) {
    const h = segs[i].h
    if (h !== '、' && !COORD.has(h)) continue
    if (!isWord(segs[i - 1]) || !isWord(segs[i + 1])) continue
    if (cur && cur[cur.length - 1][0] === i - 1) cur.push([i + 1, i + 2])
    else { cur = [[i - 1, i], [i + 1, i + 2]]; groups.push(cur) }
  }
  return groups.map((items) => ({ items, text: items.map((r) => segText(segs, r)) }))
}

/**
 * Checks the lessons against the decisions: every decision names an existing sentence with the same hanzi and item texts
 * and has a reason, and every sentence's `free` equals its decision's groups (none when fixed or undecided). Returns errors.
 */
export function checkFree(lessonsById, decisions) {
  const errors = []
  const all = new Map([...lessonsById.values()].flatMap((l) => sentences(l).map((x) => [x.key, x])))
  for (const [key, dec] of Object.entries(decisions)) {
    const x = all.get(key)
    if (!x) { errors.push(`word-order.json ${key}: no such line or grammar example with segs`); continue }
    if (x.obj.hanzi !== dec.hanzi) { errors.push(`word-order.json ${key}: hanzi "${dec.hanzi}" but the sentence is now "${x.obj.hanzi}" (review the decision)`); continue }
    if (typeof dec.reason !== 'string' || !dec.reason) errors.push(`word-order.json ${key}: needs a reason`)
    if (dec.free === undefined) continue
    if (!Array.isArray(dec.free) || !dec.free.length) { errors.push(`word-order.json ${key}: free must be a non-empty list (leave it out when fixed)`); continue }
    const segs = x.obj.segs ?? []
    for (const p of freeProblems(segs.length, dec.free.map((g) => ({ items: g.items })))) errors.push(`word-order.json ${key}: ${p}`)
    for (const g of dec.free) {
      (g.items ?? []).forEach((r, i) => { if (segText(segs, r) !== g.text?.[i]) errors.push(`word-order.json ${key}: item ${JSON.stringify(r)} is "${segText(segs, r)}", expected "${g.text?.[i]}"`) })
    }
  }
  for (const [key, x] of all) {
    const dec = decisions[key]
    const want = dec && dec.hanzi === x.obj.hanzi ? (dec.free ?? []).map((g) => ({ items: g.items })) : []
    const have = x.obj.free ?? []
    if (JSON.stringify(have) !== JSON.stringify(want)) {
      errors.push(`${key}: free ${JSON.stringify(have)} does not match lesson-overrides/word-order.json ${JSON.stringify(want)} (run node app/scripts/word-order-free.mjs apply)`)
    }
  }
  return errors
}

function loadLessons() {
  return new Map(lessonFiles().map((f) => { const l = parseKeep(readLF(resolve(lessonsDir, f))); return [l.id, l] }))
}

function apply() {
  const decisions = loadDecisions()
  let changed = 0
  for (const f of lessonFiles()) {
    const path = resolve(lessonsDir, f)
    const before = readLF(path)
    const lesson = parseKeep(before)
    for (const x of sentences(lesson)) {
      const dec = decisions[x.key]
      const free = dec && dec.hanzi === x.obj.hanzi ? (dec.free ?? []).map((g) => ({ items: g.items })) : []
      // `free` goes right after segs, so the sentence reads hanzi, segs, then its groups.
      const entries = Object.entries(x.obj).filter(([k]) => k !== 'free')
      for (const k of Object.keys(x.obj)) delete x.obj[k]
      for (const [k, v] of entries) { x.obj[k] = v; if (k === 'segs' && free.length) x.obj.free = free }
    }
    const after = JSON.stringify(lesson, null, 1) + '\n'
    if (after !== before) { writeFileSync(path, after); changed++ }
  }
  const errors = checkFree(loadLessons(), decisions)
  if (errors.length) { console.error(errors.join('\n')); process.exit(1) }
  console.log(`word-order free groups applied (${changed} lesson file${changed === 1 ? '' : 's'} changed)`)
}

function candidates() {
  const decisions = loadDecisions()
  const out = []
  for (const lesson of loadLessons().values()) {
    for (const x of candidateLines(lesson)) {
      out.push({
        key: x.key, hanzi: x.obj.hanzi, english: x.obj.english, segs: x.obj.segs.map((s, i) => `${i}:${s.h}`).join(' '),
        asked: x.asked, proposed: proposeGroups(x.obj.segs), ...(x.asked && !decisions[x.key] ? { undecided: true } : {}),
      })
    }
  }
  console.log(JSON.stringify(out, null, 1))
}

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ')
const where = (key) => key.split(':')[1]

function report() {
  const decisions = loadDecisions()
  const lessons = loadLessons()
  const rows = new Map()
  const notAsked = new Map()
  let swap = 0, fixed = 0, n = 0, asked = 0
  const doubtful = []
  for (const [lid, lesson] of lessons) {
    for (const x of candidateLines(lesson)) {
      n++
      if (!x.asked) { notAsked.set(lid, [...(notAsked.get(lid) ?? []), `${where(x.key)} ${x.obj.hanzi}`]); continue }
      asked++
      const dec = decisions[x.key]
      const groups = dec?.free ?? []
      if (groups.length) swap++; else fixed++
      const what = groups.length ? `**swappable**: ${groups.map((g) => g.text.join(' ⇄ ')).join('; ')}` : dec ? 'fixed' : 'fixed (no decision yet)'
      if (dec?.doubt) doubtful.push(`- **${lid} ${where(x.key)}** ${x.obj.hanzi} (${what.replace(/\*\*/g, '')}): ${dec.reason}`)
      if (!rows.has(lid)) rows.set(lid, [])
      rows.get(lid).push(`| ${where(x.key)} | ${cell(x.obj.hanzi)} | ${cell(x.obj.english)} | ${what}${dec?.doubt ? ' (doubtful)' : ''} | ${cell(dec?.reason ?? '')} |`)
    }
  }
  const md = [
    '# Word-order questions: which word orders are accepted',
    '',
    '> **AI-judged, not proofread.** Every decision below was made by Claude (an AI) from the Chinese line, its AI-written',
    '> English translation and the surrounding dialogue. Nobody has checked them yet; please look at the doubtful ones first.',
    '> Generated by `node app/scripts/word-order-free.mjs report` from `app/scripts/lesson-overrides/word-order.json` (edit',
    '> that file, then run `node app/scripts/word-order-free.mjs apply` and `report`).',
    '',
    'In the word-order questions with an English prompt ("Tap the Chinese words in order"), in a guided lesson, in "Fix your',
    'mistakes" and in Practice -> Sentences, a **swappable** sentence also accepts its listed items in any order among',
    'themselves; everything else (the other words and the marks such as 、 和 ，) stays where it is. The audio version ("Tap the',
    'words in the order you heard them") always needs the order of the recording. Nothing in the question shows this. "Line"',
    'is the dialogue line id, or `g<n>#0` for a grammar note\'s first example (the one made into a word-order question).',
    '',
    '## Summary',
    '',
    `- ${n} candidates: practice dialogue lines and first grammar examples containing 和 / 跟 / 、 / 還是 / 還有 / 或是 / 或者 / 與 / 及 / 也.`,
    `- ${n - asked} of them have more than ${MAX_TILES} word tiles, so they are never asked as word-order questions and need no decision (listed at the end).`,
    `- ${asked} are asked: **${swap} swappable**, **${fixed} fixed**; ${doubtful.length} decisions are marked doubtful.`,
    '',
    '## Doubtful decisions',
    '',
    ...(doubtful.length ? doubtful : ['(none)']),
    '',
    ...[...rows].flatMap(([lid, r]) => [
      `## Lesson ${lid}${lessons.get(lid)?.title?.en ? `: ${lessons.get(lid).title.en}` : ''}`, '',
      '| Line | Chinese | English | Decision | Reason |', '| --- | --- | --- | --- | --- |', ...r, '',
    ]),
    `## Not asked (more than ${MAX_TILES} word tiles)`,
    '',
    ...[...notAsked].map(([lid, xs]) => `- **${lid}**: ${xs.join('; ')}`),
    '',
  ].join('\n')
  writeFileSync(REPORT, md)
  console.log(`wrote ${REPORT}: ${n} candidates, ${asked} asked, ${swap} swappable, ${fixed} fixed, ${doubtful.length} doubtful`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2]
  if (cmd === 'apply') apply()
  else if (cmd === 'candidates') candidates()
  else if (cmd === 'report') report()
  else { console.error('usage: node app/scripts/word-order-free.mjs candidates | apply | report'); process.exit(2) }
}
