import { describe, expect, it } from 'vitest'
import { booksOpenOnLoad, booksToAdd, isBookOpen } from './bookOpen'

const keys = (b: number) => [1, 2, 3].map((l) => `${b}-${l}`)

describe('books expanded on load', () => {
  it('opens only books with a ticked lesson', () => {
    expect([...booksOpenOnLoad([1, 2, 3], keys, ['2-1', '3-3'])]).toEqual([2, 3])
    expect([...booksOpenOnLoad([1, 2, 3], keys, ['2-2'])]).toEqual([2])
  })
  it('opens only the first book when nothing is ticked, and ignores keys of unknown lessons', () => {
    expect([...booksOpenOnLoad([1, 2, 3], keys, [])]).toEqual([1])
    expect([...booksOpenOnLoad([1, 2, 3], keys, ['9-9'])]).toEqual([1])
    expect([...booksOpenOnLoad([], keys, [])]).toEqual([])
  })
  it('does not open book 1 just because it is first when another book has the ticks', () => {
    expect(booksOpenOnLoad([1, 2], keys, ['2-1']).has(1)).toBe(false)
  })
})

describe('keeping the learner\'s own choices', () => {
  it('a manual toggle beats the rule in both directions', () => {
    const open = new Set([2])
    expect(isBookOpen(2, open, { 2: false })).toBe(false)
    expect(isBookOpen(1, open, { 1: true })).toBe(true)
    expect(isBookOpen(1, open, {})).toBe(false)
  })
  it('a book that gains a tick later opens, unless the learner toggled it; nothing is ever removed', () => {
    const open = new Set([1])
    expect(booksToAdd(open, {}, [1, 2, 3], keys, ['1-1', '3-2'])).toEqual([3])
    expect(booksToAdd(open, { 3: false }, [1, 2, 3], keys, ['3-2'])).toEqual([])
    expect(booksToAdd(open, {}, [1, 2, 3], keys, [])).toEqual([])
  })
})
