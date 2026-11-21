// Structural validator for lesson JSON (no words.json or audio files needed;
// scripts/build-lessons.mjs adds those cross-checks). Plain TS with erasable
// syntax only and no DOM, so Node can import it directly.
// Exports: ValidationResult, validateLesson(x). Errors are "path: message"
// strings such as "dialogues[0].lines[1].segs: segment text must join to hanzi".
import { syllablesOf } from '../pinyinPick.ts'
import { freeProblems } from './freeOrder.ts'
import type { ClipRef, DialogueLine, LessonFile, Seg } from './types.ts'
import { LESSON_SCHEMA } from './types.ts'

export type ValidationResult = { ok: true; lesson: LessonFile } | { ok: false; errors: string[] }

type Obj = Record<string, unknown>
const BLOCKS = ['vocab', 'write', 'dialogue', 'grammar', 'speak']
/** Authored steps are exercises; the write block is generated only. */
const AUTHORED_PHASES = BLOCKS.filter((b) => b !== 'write')
const VOCAB_MODES = ['hanzi-meaning', 'hanzi-pinyin', 'meaning-hanzi', 'audio-meaning', 'audio-pinyin', 'audio-hanzi']
const AUTHORED_TYPES = ['cloze', 'word-order', 'comprehension', 'translate-choice', 'vocab-choice']
const MAX_CLIP_SECONDS = 20

const isObj = (x: unknown): x is Obj => typeof x === 'object' && x !== null && !Array.isArray(x)
const isStr = (x: unknown): x is string => typeof x === 'string'
const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const isInt = (x: unknown): x is number => Number.isInteger(x)

export function validateLesson(input: unknown): ValidationResult {
  const errors: string[] = []
  const err = (path: string, msg: string) => { errors.push(`${path}: ${msg}`) }

  /** Reads a required typed field; reports and returns undefined when wrong. */
  function str(o: Obj, key: string, path: string, opts?: { empty?: boolean }): string | undefined {
    const v = o[key]
    if (!isStr(v) || (!opts?.empty && v === '')) { err(`${path}.${key}`, 'expected a non-empty string'); return undefined }
    return v
  }
  function optStr(o: Obj, key: string, path: string) {
    if (o[key] !== undefined && !isStr(o[key])) err(`${path}.${key}`, 'expected a string')
  }
  function strList(v: unknown, path: string, min = 0): v is string[] {
    if (!Array.isArray(v) || v.length < min || !v.every(isStr)) { err(path, `expected a list of strings${min ? ` (at least ${min})` : ''}`); return false }
    return true
  }
  function obj(v: unknown, path: string): Obj | undefined {
    if (!isObj(v)) { err(path, 'expected an object'); return undefined }
    return v
  }
  function list(o: Obj, key: string, path: string): unknown[] {
    const v = o[key]
    if (!Array.isArray(v)) { err(`${path}.${key}`, 'expected a list'); return [] }
    return v
  }

  if (!isObj(input)) return { ok: false, errors: ['(root): expected an object'] }
  const root = input

  // ---- header ----
  if (root.schema !== LESSON_SCHEMA) err('schema', `expected ${LESSON_SCHEMA}, got ${JSON.stringify(root.schema)}`)
  const id = str(root, 'id', '(root)')
  if (!isInt(root.book) || (root.book as number) < 1) err('book', 'expected a positive integer')
  if (!isInt(root.lesson) || (root.lesson as number) < 1) err('lesson', 'expected a positive integer')
  if (id && isInt(root.book) && isInt(root.lesson) && id !== `${root.book}-${root.lesson}`) {
    err('id', `expected "${root.book}-${root.lesson}" to match book and lesson, got "${id}"`)
  }
  const title = obj(root.title, 'title')
  if (title) { str(title, 'zh', 'title'); str(title, 'pinyin', 'title'); str(title, 'en', 'title') }
  optStr(root, 'blurb', '(root)')
  if (!isNum(root.estMinutes) || (root.estMinutes as number) <= 0) err('estMinutes', 'expected a positive number')

  // ---- audio tracks ----
  const tracks = new Map<string, number>() // name -> duration
  if (root.audio !== undefined) {
    const audio = obj(root.audio, 'audio')
    const t = audio && obj(audio.tracks, 'audio.tracks')
    for (const [name, raw] of Object.entries(t ?? {})) {
      const p = `audio.tracks.${name}`
      const track = obj(raw, p)
      if (!track) continue
      const src = str(track, 'src', p)
      if (src && !/^lessons\/audio\/[^/]+$/.test(src)) err(`${p}.src`, 'must be inside lessons/audio/')
      if (!isNum(track.duration) || track.duration <= 0) err(`${p}.duration`, 'expected a positive number')
      else tracks.set(name, track.duration)
      if (!isNum(track.bytes) || track.bytes < 0) err(`${p}.bytes`, 'expected a non-negative number')
    }
  }

  function clip(v: unknown, path: string): ClipRef | undefined {
    const c = obj(v, path)
    if (!c) return undefined
    const track = str(c, 'track', path)
    if (!isNum(c.start) || !isNum(c.end)) { err(path, 'start and end must be numbers'); return undefined }
    if (c.start < 0) err(`${path}.start`, 'must be >= 0')
    if (c.end <= c.start) err(path, `end (${c.end}) must be greater than start (${c.start})`)
    else if (c.end - c.start > MAX_CLIP_SECONDS) err(path, `clip is longer than ${MAX_CLIP_SECONDS} seconds`)
    if (track) {
      const duration = tracks.get(track)
      if (duration === undefined) err(`${path}.track`, `unknown track "${track}"`)
      else if (c.end > duration) err(`${path}.end`, `${c.end} is past the end of track "${track}" (${duration}s)`)
    }
    return track ? { track, start: c.start, end: c.end } : undefined
  }

  /** Word-order free groups over `n` segs or tiles (freeOrder.ts); `n` undefined = there are none to group. */
  function free(v: unknown, n: number | undefined, path: string) {
    if (v === undefined) return
    if (n === undefined) { err(path, 'needs segs to group'); return }
    for (const p of freeProblems(n, v)) err(path, p)
  }
  function segs(v: unknown, path: string): Seg[] | undefined {
    if (!Array.isArray(v) || v.length === 0) { err(path, 'expected a non-empty list of segments'); return undefined }
    const out: Seg[] = []
    let ok = true
    v.forEach((raw, i) => {
      const p = `${path}[${i}]`
      const s = obj(raw, p)
      if (!s) { ok = false; return }
      const h = str(s, 'h', p)
      const py = str(s, 'p', p, { empty: true })
      optStr(s, 'wordId', p)
      if (s.wordId === '') err(`${p}.wordId`, 'must not be empty')
      if (h === undefined || py === undefined) { ok = false; return }
      out.push({ h, p: py })
    })
    return ok ? out : undefined
  }
  const joinH = (xs: Seg[]) => xs.map((s) => s.h).join('')

  // ---- dialogues ----
  const dialogueIds = new Set<string>()
  const lineIds = new Set<string>()
  const lineById = new Map<string, DialogueLine>()
  list(root, 'dialogues', '(root)').forEach((raw, di) => {
    const dp = `dialogues[${di}]`
    const d = obj(raw, dp)
    if (!d) return
    const did = str(d, 'id', dp)
    if (did) { if (dialogueIds.has(did)) err(`${dp}.id`, `duplicate dialogue id "${did}"`); dialogueIds.add(did) }
    optStr(d, 'setting', dp)
    if (d.title !== undefined) { const t = obj(d.title, `${dp}.title`); if (t) { str(t, 'zh', `${dp}.title`); str(t, 'en', `${dp}.title`) } }
    const speakers = obj(d.speakers, `${dp}.speakers`)
    for (const [key, raw2] of Object.entries(speakers ?? {})) {
      const sp = `${dp}.speakers.${key}`
      const s = obj(raw2, sp)
      if (!s) continue
      const n = obj(s.name, `${sp}.name`)
      if (n) { str(n, 'zh', `${sp}.name`); str(n, 'pinyin', `${sp}.name`); str(n, 'en', `${sp}.name`) }
      if (s.side !== 'left' && s.side !== 'right') err(`${sp}.side`, `expected "left" or "right", got ${JSON.stringify(s.side)}`)
    }
    const lines = list(d, 'lines', dp)
    if (lines.length === 0 && Array.isArray(d.lines)) err(`${dp}.lines`, 'expected at least one line')
    const lastStart = new Map<string, number>()
    lines.forEach((rawLine, li) => {
      const lp = `${dp}.lines[${li}]`
      const l = obj(rawLine, lp)
      if (!l) return
      const lid = str(l, 'id', lp)
      if (lid) { if (lineIds.has(lid)) err(`${lp}.id`, `duplicate line id "${lid}"`); lineIds.add(lid) }
      const speaker = str(l, 'speaker', lp)
      if (speaker && speakers && !(speaker in speakers)) err(`${lp}.speaker`, `unknown speaker "${speaker}"`)
      const hanzi = str(l, 'hanzi', lp)
      str(l, 'pinyin', lp); str(l, 'english', lp)
      optStr(l, 'tts', lp)
      if (l.practice !== undefined && typeof l.practice !== 'boolean') err(`${lp}.practice`, 'expected a boolean')
      let lineSegs: Seg[] | undefined
      if (l.segs !== undefined) {
        lineSegs = segs(l.segs, `${lp}.segs`)
        if (lineSegs && hanzi !== undefined && joinH(lineSegs) !== hanzi) {
          err(`${lp}.segs`, `segment text "${joinH(lineSegs)}" must join to hanzi "${hanzi}"`)
        }
      }
      free(l.free, lineSegs?.length, `${lp}.free`)
      let audio: ClipRef | undefined
      if (l.audio !== undefined) {
        audio = clip(l.audio, `${lp}.audio`)
        if (audio) {
          const prev = lastStart.get(audio.track)
          if (prev !== undefined && audio.start < prev) err(`${lp}.audio`, `starts at ${audio.start}s, before the previous line's clip (${prev}s)`)
          lastStart.set(audio.track, audio.start)
        }
      }
      if (lid && hanzi !== undefined) {
        lineById.set(lid, { id: lid, speaker: speaker ?? '', hanzi, pinyin: '', english: '', segs: lineSegs, audio })
      }
    })
  })

  // ---- grammar ----
  const grammarIds = new Set<string>()
  list(root, 'grammar', '(root)').forEach((raw, gi) => {
    const gp = `grammar[${gi}]`
    const g = obj(raw, gp)
    if (!g) return
    const gid = str(g, 'id', gp)
    if (gid) { if (grammarIds.has(gid)) err(`${gp}.id`, `duplicate grammar id "${gid}"`); grammarIds.add(gid) }
    const t = obj(g.title, `${gp}.title`)
    if (t) { str(t, 'en', `${gp}.title`); optStr(t, 'zh', `${gp}.title`) }
    str(g, 'pattern', gp)
    strList(g.explanation, `${gp}.explanation`, 1)
    optStr(g, 'watchOut', gp)
    if (g.highlight !== undefined && strList(g.highlight, `${gp}.highlight`) && g.highlight.some((h) => h === '')) err(`${gp}.highlight`, 'fragments must not be empty')
    const exchanges = new Map<number, number[]>()
    list(g, 'examples', gp).forEach((rawEx, ei) => {
      const ep = `${gp}.examples[${ei}]`
      const e = obj(rawEx, ep)
      if (!e) return
      str(e, 'hanzi', ep); str(e, 'pinyin', ep); str(e, 'english', ep)
      let exSegs: Seg[] | undefined
      if (e.segs !== undefined) {
        exSegs = segs(e.segs, `${ep}.segs`)
        if (exSegs && isStr(e.hanzi) && joinH(exSegs) !== e.hanzi) err(`${ep}.segs`, `segment text "${joinH(exSegs)}" must join to hanzi "${e.hanzi}"`)
      }
      free(e.free, exSegs?.length, `${ep}.free`)
      if (e.audio !== undefined) clip(e.audio, `${ep}.audio`)
      if (e.lineRef !== undefined && (!isStr(e.lineRef) || !lineIds.has(e.lineRef))) err(`${ep}.lineRef`, `unknown line "${String(e.lineRef)}"`)
      if (e.turn !== undefined && e.turn !== 'A' && e.turn !== 'B') err(`${ep}.turn`, `expected "A" or "B", got ${JSON.stringify(e.turn)}`)
      if (e.exchange !== undefined) {
        if (!isInt(e.exchange) || (e.exchange as number) < 1) err(`${ep}.exchange`, 'expected a positive integer')
        else exchanges.set(e.exchange as number, [...(exchanges.get(e.exchange as number) ?? []), ei])
      }
      if ((e.turn === undefined) !== (e.exchange === undefined)) err(ep, '`turn` and `exchange` go together')
    })
    for (const [x, at] of exchanges) {
      if (at.length < 2) err(`${gp}.examples[${at[0]}].exchange`, `exchange ${x} has only one example`)
      else if (at[at.length - 1] - at[0] !== at.length - 1) err(`${gp}.examples[${at[0]}].exchange`, `exchange ${x} must be consecutive examples`)
    }
  })

  // ---- intro ----
  list(root, 'intro', '(root)').forEach((raw, i) => {
    const p = `intro[${i}]`
    const c = obj(raw, p)
    if (!c) return
    switch (c.kind) {
      case 'vocab':
        strList(c.wordIds, `${p}.wordIds`, 1)
        optStr(c, 'note', p)
        break
      case 'text':
        str(c, 'title', p); strList(c.body, `${p}.body`, 1); optStr(c, 'image', p)
        break
      case 'grammar':
        if (!isStr(c.grammarId) || !grammarIds.has(c.grammarId)) err(`${p}.grammarId`, `unknown grammar note "${String(c.grammarId)}"`)
        break
      case 'dialogue':
        if (!isStr(c.dialogueId) || !dialogueIds.has(c.dialogueId)) err(`${p}.dialogueId`, `unknown dialogue "${String(c.dialogueId)}"`)
        break
      default:
        err(`${p}.kind`, `unknown card kind ${JSON.stringify(c.kind)}`)
    }
  })

  // ---- authored steps ----
  if (root.steps !== undefined) {
    const stepIds = new Set<string>()
    list(root, 'steps', '(root)').forEach((raw, i) => {
      const p = `steps[${i}]`
      const s = obj(raw, p)
      if (!s) return
      const sid = str(s, 'id', p)
      if (sid) { if (stepIds.has(sid)) err(`${p}.id`, `duplicate step id "${sid}"`); stepIds.add(sid) }
      if (!isStr(s.phase) || !AUTHORED_PHASES.includes(s.phase)) err(`${p}.phase`, `expected one of ${AUTHORED_PHASES.join(', ')}`)
      if (!isInt(s.attempt) || (s.attempt as number) < 0) err(`${p}.attempt`, 'expected an integer >= 0')
      optStr(s, 'explain', p)
      if (!isStr(s.type) || !AUTHORED_TYPES.includes(s.type)) {
        err(`${p}.type`, `expected one of ${AUTHORED_TYPES.join(', ')}, got ${JSON.stringify(s.type)}`)
        return
      }
      if (s.lineId !== undefined && (!isStr(s.lineId) || !lineIds.has(s.lineId))) err(`${p}.lineId`, `unknown line "${String(s.lineId)}"`)
      if (s.audio !== undefined) clip(s.audio, `${p}.audio`)
      optStr(s, 'tts', p)
      /** The answer must be among the options exactly once. */
      const once = (options: unknown, answer: string, path: string) => {
        if (!strList(options, `${path}.options`, 2)) return
        const n = options.filter((o) => o === answer).length
        if (n !== 1) err(`${path}.options`, `must contain the answer "${answer}" exactly once (found ${n})`)
      }
      switch (s.type) {
        case 'vocab-choice': {
          const wordId = str(s, 'wordId', p)
          if (!isStr(s.mode) || !VOCAB_MODES.includes(s.mode)) err(`${p}.mode`, `expected one of ${VOCAB_MODES.join(', ')}`)
          const answer = str(s, 'answer', p)
          if (s.pick !== undefined && s.pick !== 'tiles') err(`${p}.pick`, "expected 'tiles' when present")
          if (wordId && answer && s.pick === 'tiles') {
            // Tile steps: toneless syllables, the bank holding every syllable of the answer as often as it occurs.
            if (strList(s.options, `${p}.options`, 1)) {
              const need = syllablesOf(answer.split('/')[0]).map((x) => x.plain)
              const missing = need.filter((q) => (s.options as string[]).filter((o) => o === q).length < need.filter((z) => z === q).length)
              if (!need.length || missing.length) err(`${p}.options`, `must hold every syllable of "${answer}" as toneless tiles`)
            }
          } else if (wordId && answer) once(s.options, answer, p)
          break
        }
        case 'translate-choice': {
          if (!isStr(s.lineId)) err(`${p}.lineId`, 'expected a line id')
          str(s, 'hanzi', p); str(s, 'pinyin', p)
          const answer = str(s, 'answer', p)
          if (answer) once(s.options, answer, p)
          break
        }
        case 'cloze': {
          const cs = segs(s.segs, `${p}.segs`)
          str(s, 'english', p)
          if (!isInt(s.blank)) { err(`${p}.blank`, 'expected an integer index'); break }
          if (!cs) break
          const blank = s.blank as number
          if (blank < 0 || blank >= cs.length) err(`${p}.blank`, `index ${blank} is outside the ${cs.length} segments`)
          else if (cs[blank].p === '') err(`${p}.blank`, `segment ${blank} ("${cs[blank].h}") is punctuation and cannot be blanked`)
          else once(s.options, cs[blank].h, p)
          break
        }
        case 'word-order': {
          const prompt = obj(s.prompt, `${p}.prompt`)
          if (prompt) {
            if (prompt.english !== undefined) str(prompt, 'english', `${p}.prompt`)
            else if (prompt.audio !== undefined) { clip(prompt.audio, `${p}.prompt.audio`); optStr(prompt, 'tts', `${p}.prompt`) }
            else err(`${p}.prompt`, 'expected "english" or "audio"')
          }
          const answer = segs(s.answer, `${p}.answer`)
          const bank = segs(s.bank, `${p}.bank`)
          if (answer && bank) {
            const left = new Map<string, number>()
            for (const b of bank) left.set(b.h, (left.get(b.h) ?? 0) + 1)
            for (const a of answer) {
              const n = left.get(a.h) ?? 0
              if (n === 0) err(`${p}.bank`, `missing tile "${a.h}" needed by the answer`)
              else left.set(a.h, n - 1)
            }
          }
          if (s.accept !== undefined) strList(s.accept, `${p}.accept`)
          free(s.free, answer?.length, `${p}.free`)
          if (s.free !== undefined && prompt && prompt.english === undefined) err(`${p}.free`, 'only for an English prompt (an audio prompt follows the recording)')
          break
        }
        case 'comprehension': {
          if (!isStr(s.dialogueId) || !dialogueIds.has(s.dialogueId)) err(`${p}.dialogueId`, `unknown dialogue "${String(s.dialogueId)}"`)
          str(s, 'question', p)
          if (strList(s.options, `${p}.options`, 2)) {
            if (!isInt(s.answerIndex) || (s.answerIndex as number) < 0 || (s.answerIndex as number) >= s.options.length) {
              err(`${p}.answerIndex`, `expected an index from 0 to ${s.options.length - 1}, got ${JSON.stringify(s.answerIndex)}`)
            }
          }
          if (s.lineRefs !== undefined && strList(s.lineRefs, `${p}.lineRefs`)) {
            s.lineRefs.forEach((r, k) => { if (!lineIds.has(r)) err(`${p}.lineRefs[${k}]`, `unknown line "${r}"`) })
          }
          break
        }
      }
    })
  }

  // ---- generate ----
  if (root.generate !== undefined) {
    const g = obj(root.generate, 'generate')
    if (g) {
      if (g.flow !== undefined && (!Array.isArray(g.flow) || !g.flow.every((b) => isStr(b) && BLOCKS.includes(b)))) {
        err('generate.flow', `expected a list of ${BLOCKS.join(', ')}`)
      }
      for (const k of ['maxExercises', 'introBatch', 'speakLines']) {
        if (g[k] !== undefined && (!isInt(g[k]) || (g[k] as number) < 0)) err(`generate.${k}`, 'expected an integer >= 0')
      }
      if (g.neverDistract !== undefined) strList(g.neverDistract, 'generate.neverDistract')
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, lesson: input as unknown as LessonFile }
}
