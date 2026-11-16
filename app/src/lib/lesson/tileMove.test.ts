import { describe, expect, it } from 'vitest'
import { caretBox, gapAt, gapIndexAt, gapOf, insertKey, isOver, moveKey, passedThreshold, removeKey, type Box } from './tileMove'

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
  it('above the first row uses the first row, below the last uses the last', () => {
    expect(gapIndexAt(line, 70, -40)).toBe(2)
    expect(gapIndexAt(line, 5, 400)).toBe(3)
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

describe('caretBox', () => {
  const container: Box = { left: -8, top: -8, width: 200, height: 130 }
  it('sits halfway into the gap before or after the anchor tile, relative to the container', () => {
    expect(caretBox(line, { index: 1, anchor: 1, side: 'before' }, container)).toEqual({ left: 52, top: 8, height: 50 })
    expect(caretBox(line, { index: 3, anchor: 2, side: 'after' }, container)).toEqual({ left: 148, top: 8, height: 50 })
    expect(caretBox(line, { index: 3, anchor: 3, side: 'before' }, container)).toEqual({ left: 4, top: 66, height: 50 })
  })
  it('an empty line puts it at the content start', () => {
    expect(caretBox([], { index: 0, anchor: -1, side: 'before' }, { left: 0, top: 0, width: 300, height: 76 })).toEqual({ left: 8, top: 8, height: 60 })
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
