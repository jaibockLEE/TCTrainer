/// <reference types="node" />
// Every word's play button (flashcard "What did you hear?", Write, Speak, Choice, guided-lesson word cards...) goes
// through playWord(): public/audio/<id>.mp3 when audio/manifest.json lists it, else the device voice reading
// speakableText(). This checks that each study word has a real recording on disk, listed in the manifest, and that
// every word (including repeats and lesson-referenced ids) resolves to one, or at least to something speakable.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import overrides from './speech-overrides.json'
import { speakableText, WORDS, WORDS_BY_ID, STUDY_WORDS } from '../lib/vocab'

const pub = resolve(dirname(fileURLToPath(import.meta.url)), '../../public')
const audioDir = resolve(pub, 'audio')
const manifest = new Set<string>(JSON.parse(readFileSync(resolve(audioDir, 'manifest.json'), 'utf8')))
/** A real recording is several kB (the shortest clip is about 8 kB); anything smaller is empty or truncated. */
const MIN_BYTES = 4000

/** Words whose play button cannot play a good recording, with the reason. */
function audioProblems(): string[] {
  const problems: string[] = []
  for (const w of WORDS) {
    const id = w.repeatOf ?? w.id
    if (w.repeatOf && !WORDS_BY_ID.has(w.repeatOf)) problems.push(`${w.id} (${w.hanzi}): repeatOf ${w.repeatOf} is not a word`)
    const file = resolve(audioDir, `${id}.mp3`)
    const where = `${w.id} (${w.hanzi})`
    if (!manifest.has(id)) problems.push(`${where}: ${id} is not listed in audio/manifest.json (plays the device voice only)`)
    if (!existsSync(file)) { problems.push(`${where}: audio/${id}.mp3 is missing`); continue }
    const body = readFileSync(file)
    if (body.length < MIN_BYTES) problems.push(`${where}: audio/${id}.mp3 is only ${body.length} bytes`)
    const mp3 = (body[0] === 0xff && (body[1] & 0xe0) === 0xe0) || body.subarray(0, 3).toString('latin1') === 'ID3'
    if (!mp3) problems.push(`${where}: audio/${id}.mp3 does not start like an MP3`)
    if (!speakableText(w).trim()) problems.push(`${where}: no text for the device-voice fallback`)
  }
  return problems
}

describe('word audio', () => {
  it('every word has a real, listed recording', () => {
    expect(audioProblems()).toEqual([])
  })

  it('the manifest lists only files that exist, and every file is listed', () => {
    const files = readdirSync(audioDir).filter((f) => f.endsWith('.mp3')).map((f) => f.slice(0, -4))
    expect([...manifest].filter((id) => !files.includes(id))).toEqual([])
    expect(files.filter((id) => !manifest.has(id))).toEqual([])
    expect(files.filter((id) => statSync(resolve(audioDir, `${id}.mp3`)).size < MIN_BYTES)).toEqual([])
  })

  it('study words and the manifest agree', () => {
    expect(STUDY_WORDS.filter((w) => !manifest.has(w.id)).map((w) => w.id)).toEqual([])
  })

  it('speech overrides point at real words', () => {
    const ids = Object.keys(overrides).filter((k) => !k.startsWith('_'))
    expect(ids.filter((id) => !WORDS_BY_ID.has(id))).toEqual([])
  })
})
