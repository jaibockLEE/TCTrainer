import { describe, expect, it } from 'vitest'
import strokeChars from './strokeChars.json'
import { NO_STROKE_CHARS } from './noStrokes'
import words from './words.json'

// Same logic as writtenForm() in src/lib/vocab.ts.
function writtenForm(hanzi: string): string {
  const variants = hanzi.split('/').map((v) => v.trim())
  const v = variants.find((x) => /[㐀-鿿]/.test(x)) ?? variants[0]
  return v.replace(/（.*?）|\(.*?\)/g, '')
}

const chars = [...new Set(words.flatMap((w) => writtenForm(w.hanzi).match(/[㐀-鿿]/g) ?? []))]
// Only the keys (file names) are used; the stroke files themselves are never loaded.
const files = new Set(Object.keys(import.meta.glob('../../public/hanzi/*.json')))
const hasFile = (c: string) => files.has(`../../public/hanzi/${c}.json`)

describe('stroke data coverage', () => {
  it('every study character has stroke data or is allowlisted', () => {
    expect(chars.filter((c) => !hasFile(c) && !NO_STROKE_CHARS.includes(c))).toEqual([])
  })
  it('allowlisted characters really have no file', () => {
    expect(NO_STROKE_CHARS.filter(hasFile)).toEqual([])
  })
  it('strokeChars.json is the sorted set of study characters with a file', () => {
    expect(strokeChars).toEqual(chars.filter(hasFile).sort())
  })
})
