import { describe, expect, it } from 'vitest'
import { dropAt, gapAt, gapIndexAt, gapOf, gapSlot, insertKey, isOver, moveKey, passedThreshold, removeKey, type Box } from './tileMove'

// Two rows of 40x50 tiles with 8px gaps: row 1 at y 0..50 (tiles 0,1,2), row 2 at y 58..108 (tiles 3,4).
const box = (left: number, top: number): Box => ({ left, top, width: 40, height: 50 })
const line: Box[] = [box(0, 0), box(48, 0), box(96, 0), box(0, 58), box(48, 58)]

describe('insertKey', () => {
  it('inserts at the start, between and at the end', () => {
    expect(insertKey(['a', 'b'], 'x', 0)).toEqual(['x', 'a', 'b'])
    expect(insertKey(['a', 'b'], 'x', 1)).toEqual(['a', 'x', 'b'])
    expect(insertKey(['a', 'b'], 'x', 2)).toEqual(['a', 'b', 'x'])
    expect(insertKey([], 'x', 0)).toEqual(['x'])
  })
  it('clamps out-of-range gaps', () => {
    expect(insertKey(['a'], 'x', -3)).toEqual(['x', 'a'])
    expect(insertKey(['a'], 'x', 9)).toEqual(['a', 'x'])
  })
  it('moves a key that is already placed instead of duplicating it', () => {
    expect(insertKey(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b'])
  })
  it('does not mutate its input', () => {
    const o = ['a', 'b']
    insertKey(o, 'x', 1)
    expect(o).toEqual(['a', 'b'])
  })
})

describe('moveKey', () => {
  const o = ['a', 'b', 'c', 'd']
  it('moves left and right, counting gaps in the current line', () => {
    expect(moveKey(o, 'c', 0)).toEqual(['c', 'a', 'b', 'd'])
    expect(moveKey(o, 'a', 4)).toEqual(['b', 'c', 'd', 'a'])
    expect(moveKey(o, 'a', 2)).toEqual(['b', 'a', 'c', 'd']) // between b and c
    expect(moveKey(o, 'd', 1)).toEqual(['a', 'd', 'b', 'c'])
  })
  it('dropping next to itself changes nothing', () => {
    expect(moveKey(o, 'b', 1)).toEqual(o)
    expect(moveKey(o, 'b', 2)).toEqual(o)
  })
  it('a key not in the line leaves the order alone', () => {
    expect(moveKey(o, 'z', 0)).toEqual(o)
  })
})

describe('removeKey', () => {
  it('removes only that key', () => {
    expect(removeKey(['a', 'b', 'c'], 'b')).toEqual(['a', 'c'])
    expect(removeKey(['a'], 'z')).toEqual(['a'])
  })
})

describe('gapAt', () => {
  it('no tiles: gap 0', () => {
    expect(gapAt([], 10, 10)).toEqual({ index: 0, anchor: -1, side: 'before' })
  })
  it('picks the gap by tile centres within the row under the pointer', () => {
    expect(gapIndexAt(line, 5, 25)).toBe(0) // left half of tile 0
    expect(gapIndexAt(line, 30, 25)).toBe(1) // right half of tile 0
    expect(gapIndexAt(line, 70, 25)).toBe(2) // right half of tile 1
    expect(gapIndexAt(line, 10, 80)).toBe(3) // start of row 2
    expect(gapIndexAt(line, 60, 80)).toBe(4)
    expect(gapIndexAt(line, 200, 80)).toBe(5) // end of the line
  })
  it('the end of a wrapped row is drawn after its last tile', () => {
    expect(gapAt(line, 300, 20)).toEqual({ index: 3, anchor: 2, side: 'after' })
    expect(gapAt(line, 5, 70)).toEqual({ index: 3, anchor: 3, side: 'before' })
  })
  it('above the first row uses the first row, below the last row is the end of the line', () => {
    expect(gapIndexAt(line, 70, -40)).toBe(2)
    expect(gapIndexAt(line, 5, 400)).toBe(5)
    expect(gapAt(line, 5, 109)).toEqual({ index: 5, anchor: 4, side: 'after' })
    expect(gapIndexAt(line, 5, 108)).toBe(3) // still on the last row
  })
  it('the gap between rows belongs to the row above', () => {
    expect(gapIndexAt(line, 5, 54)).toBe(3)
    expect(gapIndexAt(line, 5, 50)).toBe(0)
  })
})

describe('gapOf', () => {
  it('maps a bare index to a gap', () => {
    expect(gapOf(0, 3)).toEqual({ index: 0, anchor: -1, side: 'before' })
    expect(gapOf(3, 1)).toEqual({ index: 1, anchor: 1, side: 'before' })
    expect(gapOf(3, 3)).toEqual({ index: 3, anchor: 2, side: 'after' })
    expect(gapOf(3, 7)).toEqual({ index: 3, anchor: 2, side: 'after' })
  })
})

describe('dropAt', () => {
  it('inserts a bank key at a gap of the line', () => {
    expect(dropAt(['a', 'b'], 'x', 1)).toEqual(['a', 'x', 'b'])
    expect(dropAt([], 'x', 0)).toEqual(['x'])
  })
  it('a placed key counts gaps in the line without itself', () => {
    expect(dropAt(['a', 'b', 'c', 'd'], 'a', 3)).toEqual(['b', 'c', 'd', 'a'])
    expect(dropAt(['a', 'b', 'c', 'd'], 'd', 0)).toEqual(['d', 'a', 'b', 'c'])
    expect(dropAt(['a', 'b', 'c', 'd'], 'b', 1)).toEqual(['a', 'b', 'c', 'd']) // its own place
    expect(dropAt(['a', 'b', 'c', 'd'], 'b', 2)).toEqual(['a', 'c', 'b', 'd'])
  })
})

describe('gapSlot', () => {
  it('a bank key: the gap is the slot', () => {
    expect(gapSlot(['a', 'b'], 'x', 0)).toBe(0)
    expect(gapSlot(['a', 'b'], 'x', 2)).toBe(2)
    expect(gapSlot(['a', 'b'], 'x', 9)).toBe(2)
  })
  it('a placed key (still rendered, hidden): gaps at or after it skip over it', () => {
    const o = ['a', 'b', 'c']
    expect(gapSlot(o, 'b', 0)).toBe(0) // before a
    expect(gapSlot(o, 'b', 1)).toBe(2) // between a and c: after the hidden b
    expect(gapSlot(o, 'b', 2)).toBe(3) // after c
    expect(gapSlot(o, 'b', 5)).toBe(3)
  })
  it('the placeholder and dropAt agree: rendering the line with the gap shows the order the drop makes', () => {
    const o = ['a', 'b', 'c', 'd']
    for (const key of ['b', 'x']) {
      for (let g = 0; g <= (key === 'x' ? 4 : 3); g++) {
        const slot = gapSlot(o, key, g)
        const shown = [...o.slice(0, slot), '_', ...o.slice(slot)].filter((k) => k !== key).map((k) => (k === '_' ? key : k))
        expect(shown).toEqual(dropAt(o, key, g))
      }
    }
  })
})

/** A flex-wrap line: boxes for tiles of `widths` (50 tall, 8px gaps) in a `width` px row, with an optional placeholder of
 *  `gapW` px before tile `gapAt`. Returns the TILE boxes only (the placeholder is left out, as WordOrder does). */
function flow(widths: number[], width: number, gap?: { at: number; w: number }): Box[] {
  const items = widths.map((w, i) => ({ w, tile: i }))
  if (gap) items.splice(gap.at, 0, { w: gap.w, tile: -1 })
  const out: Box[] = []
  let x = 0, y = 0
  for (const it of items) {
    if (x > 0 && x + it.w > width) { x = 0; y += 58 }
    if (it.tile >= 0) out[it.tile] = { left: x, top: y, width: it.w, height: 50 }
    x += it.w + 8
  }
  return out
}

describe('gapAt with the gap opened (no flicker)', () => {
  it('after opening the placeholder at the gap a pointer gives, the same pointer gives the same gap', () => {
    const lines = [[48, 72, 48, 96, 60, 48], [100, 100, 100], [48, 48, 48, 48, 48, 48, 48, 48], [140, 48, 90, 48]]
    let tried = 0
    for (const widths of lines) {
      for (const width of [200, 260, 304, 380]) {
        for (const gw of [48, 72, 120]) {
          for (let y = -20; y <= 200; y += 7) {
            for (let x = -10; x <= width + 10; x += 5) {
              const closed = flow(widths, width)
              const g = gapIndexAt(closed, x, y)
              const open = flow(widths, width, { at: g, w: gw })
              expect(gapIndexAt(open, x, y), JSON.stringify({ widths, width, gw, x, y, g })).toBe(g)
              tried++
            }
          }
        }
      }
    }
    expect(tried).toBeGreaterThan(1000)
  })
  it('the pointer over the opened placeholder itself keeps that gap', () => {
    const widths = [48, 72, 48, 96]
    for (let g = 0; g <= widths.length; g++) {
      const open = flow(widths, 304, { at: g, w: 60 })
      // The placeholder's box: right after tile g-1 (or at the start), or wrapped to the next row.
      const prev = open[g - 1], next = open[g]
      let left = prev ? prev.left + prev.width + 8 : 0, top = prev ? prev.top : 0
      if (prev && left + 60 > 304) { left = 0; top += 58 }
      expect(next === undefined || next.left > left || next.top > top).toBe(true)
      expect(gapIndexAt(open, left + 30, top + 25)).toBe(g)
    }
  })
})

describe('isOver', () => {
  it('tests the box grown by the slack', () => {
    const b: Box = { left: 10, top: 10, width: 100, height: 50 }
    expect(isOver(b, 50, 30)).toBe(true)
    expect(isOver(b, 5, 30)).toBe(false)
    expect(isOver(b, 5, 30, 8)).toBe(true)
    expect(isOver(b, 50, 75, 8)).toBe(false)
  })
})

describe('passedThreshold', () => {
  it('a small wobble is still a tap; touch needs more movement than a mouse', () => {
    expect(passedThreshold(3, 3, 'mouse')).toBe(false)
    expect(passedThreshold(6, 0, 'mouse')).toBe(true)
    expect(passedThreshold(0, 7, 'pen')).toBe(true)
    expect(passedThreshold(7, 0, 'touch')).toBe(false)
    expect(passedThreshold(8, 8, 'touch')).toBe(true)
  })
})
