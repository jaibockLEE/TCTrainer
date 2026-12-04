import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { normalise, parseShapes, recognise, resample, score, type Point } from './match'
import { HANDWRITING_FILE } from './data'

const APP = resolve(__dirname, '../../..')
const shapes = parseShapes(readFileSync(resolve(APP, 'public/handwriting', HANDWRITING_FILE), 'utf8'))
const bookChars: string[] = JSON.parse(readFileSync(resolve(APP, 'src/data/strokeChars.json'), 'utf8'))

/** A character "handwritten": its real stroke centre lines, moved, scaled, squashed a little and wobbly. */
function written(ch: string, seed: number, opts: { order?: boolean } = {}): Point[][] {
  // hanzi-writer-data, or public/hanzi for the characters added from AnimCJK (嚐, 溼).
  const upstream = resolve(APP, 'node_modules/hanzi-writer-data', `${ch}.json`)
  const { medians } = JSON.parse(readFileSync(existsSync(upstream) ? upstream : resolve(APP, 'public/hanzi', `${ch}.json`), 'utf8')) as { medians: [number, number][][] }
  let s = seed
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648 }
  const scale = 0.2 + rnd() * 0.15, sx = scale * (0.9 + rnd() * 0.2), dx = rnd() * 60, dy = rnd() * 60
  const strokes = medians.map((m) => m.map(([x, y]) => ({ x: dx + x * sx + (rnd() - 0.5) * 8, y: dy + (900 - y) * scale + (rnd() - 0.5) * 8 })))
  if (opts.order && strokes.length > 2) [strokes[0], strokes[1]] = [strokes[1], strokes[0]]
  return strokes
}

describe('handwriting shapes file', () => {
  it('has thousands of Traditional characters, every book character, and no simplified-only forms', () => {
    expect(shapes.length).toBeGreaterThan(6000)
    const have = new Set(shapes.map((s) => s.ch))
    expect(bookChars.filter((c) => !have.has(c))).toEqual([])
    for (const c of ['們', '臺', '灣', '學', '謝', '說']) expect(have.has(c)).toBe(true)
    for (const c of ['们', '学', '谢', '说']) expect(have.has(c)).toBe(false)
  })
})

describe('resample and normalise', () => {
  it('spaces points evenly and keeps a dot as a dot', () => {
    const r = resample([{ x: 0, y: 0 }, { x: 10, y: 0 }], 6)
    expect(r.map((p) => p.x)).toEqual([0, 2, 4, 6, 8, 10])
    expect(resample([{ x: 3, y: 4 }], 3)).toEqual([{ x: 3, y: 4 }, { x: 3, y: 4 }, { x: 3, y: 4 }])
  })
  it('ignores where and how big the character was written', () => {
    const a = normalise([[{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 5, y: -5 }, { x: 5, y: 5 }]])
    const b = normalise([[{ x: 100, y: 100 }, { x: 300, y: 100 }], [{ x: 200, y: 0 }, { x: 200, y: 200 }]])
    expect(score(a, b)).toBeLessThan(1e-9)
  })
})

describe('recognise', () => {
  it('nothing drawn gives no candidates', () => {
    expect(recognise([], shapes)).toEqual([])
  })

  it('finds simple and complex characters written roughly', () => {
    for (const ch of ['一', '人', '大', '好', '我', '你', '們', '學', '臺', '謝']) {
      expect(recognise(written(ch, 7), shapes, 3), ch).toContain(ch)
    }
  })

  it('finds the characters added from AnimCJK (嚐, 溼)', () => {
    for (const ch of ['嚐', '溼']) expect(recognise(written(ch, 5), shapes, 3), ch).toContain(ch)
  })

  it('finds most book characters first and nearly all in the top 8', () => {
    const sample = bookChars.filter((_, i) => i % 3 === 0)
    let first = 0, top8 = 0
    for (const [i, ch] of sample.entries()) {
      const got = recognise(written(ch, i + 1), shapes, 8)
      if (got[0] === ch) first++
      if (got.includes(ch)) top8++
    }
    expect(first / sample.length).toBeGreaterThan(0.85)
    expect(top8 / sample.length).toBeGreaterThan(0.97)
  })

  it('still finds a character written in the wrong stroke order', () => {
    let found = 0
    const sample = ['好', '我', '學', '他', '們', '說', '話', '書', '的', '是']
    for (const [i, ch] of sample.entries()) if (recognise(written(ch, i + 3, { order: true }), shapes, 8).includes(ch)) found++
    expect(found).toBeGreaterThanOrEqual(9)
  })
})
