import { describe, expect, it, vi } from 'vitest'
import { BOOKS_OPEN_KEY, booksOpenOnLoad, booksToAdd, isBookOpen, parseSavedBooks, rememberToggle, sessionToggles } from './bookOpen'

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

describe('saved open/closed state', () => {
  it('a saved choice beats the tick rule in both directions, so the default tick cannot force Book 1 open', () => {
    expect([...booksOpenOnLoad([1, 2, 3], keys, ['1-1'], { 1: false })]).toEqual([])
    expect([...booksOpenOnLoad([1, 2, 3], keys, ['1-1'], { 1: false, 3: true })]).toEqual([3])
    expect([...booksOpenOnLoad([1, 2, 3], keys, ['2-1'], { 2: false, 1: true })]).toEqual([1])
  })
  it('books without a saved choice follow the rule; the first-book fallback applies only to an unsaved first book', () => {
    expect([...booksOpenOnLoad([1, 2, 3], keys, ['3-1'], { 1: false })]).toEqual([3])
    expect([...booksOpenOnLoad([1, 2, 3], keys, [], { 3: false })]).toEqual([1])
    expect([...booksOpenOnLoad([1, 2, 3], keys, [], { 1: false })]).toEqual([])
    expect([...booksOpenOnLoad([1, 2, 3, 4], keys, ['4-1'], { 4: false })]).toEqual([1])
  })
  it('a new book (not in the saved state) just follows the rule', () => {
    expect([...booksOpenOnLoad([1, 2, 3], keys, ['3-2'], { 1: false, 2: false })]).toEqual([3])
  })
  it('ticks arriving later never open a book with a saved choice', () => {
    expect(booksToAdd(new Set(), { 1: false }, [1, 2], keys, ['1-1', '2-1'])).toEqual([2])
  })
  it('malformed storage is ignored', () => {
    expect(parseSavedBooks(null)).toEqual({})
    expect(parseSavedBooks('')).toEqual({})
    expect(parseSavedBooks('{nope')).toEqual({})
    expect(parseSavedBooks('[true,false]')).toEqual({})
    expect(parseSavedBooks('"x"')).toEqual({})
    expect(parseSavedBooks('{"1":false,"2":"yes","x":true,"-1":true,"1.5":true,"3":true}')).toEqual({ 1: false, 3: true })
  })
})

describe('storage round trip', () => {
  const store = new Map<string, string>()
  const stub = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }
  it('remembers toggles and merges them with what was stored', () => {
    vi.stubGlobal('localStorage', stub)
    store.set(BOOKS_OPEN_KEY, '{"2":true}')
    rememberToggle(1, false)
    expect(JSON.parse(store.get(BOOKS_OPEN_KEY)!)).toEqual({ 1: false, 2: true })
    expect(sessionToggles()).toEqual({ 1: false, 2: true })
    vi.unstubAllGlobals()
  })
  it('does not throw when storage is unavailable, and still remembers for the session', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') }, setItem: () => { throw new Error('blocked') } })
    expect(() => rememberToggle(7, true)).not.toThrow()
    expect(sessionToggles()[7]).toBe(true)
    vi.unstubAllGlobals()
  })
})
