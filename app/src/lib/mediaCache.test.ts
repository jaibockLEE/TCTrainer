import { describe, expect, it, vi } from 'vitest'
import { bookRevisions, evictions, isBookFile, Lru, mediaKey, parseRange, RUNTIME_MAX_BYTES, RUNTIME_MEDIA, WAIT_MAX_BYTES, waitForDownload, warmAllowed } from './mediaCache'

describe('mediaKey', () => {
  it('drops query and fragment and resolves relative paths', () => {
    expect(mediaKey('https://tctrainer.app/audio/b1-1-1.mp3?x=1#t=2')).toBe('https://tctrainer.app/audio/b1-1-1.mp3')
    expect(mediaKey('lessons/audio/1-1-text.mp3', 'https://tctrainer.app/')).toBe('https://tctrainer.app/lessons/audio/1-1-text.mp3')
  })
  it('percent-encodes like a request URL (stroke data named by character)', () => {
    expect(mediaKey('hanzi/您.json', 'https://tctrainer.app/')).toBe('https://tctrainer.app/hanzi/%E6%82%A8.json')
  })
})

describe('isBookFile', () => {
  it.each([
    ['https://a/audio/b1-1-1.mp3', true],
    ['https://a/lessons/audio/1-1-text.mp3', true],
    ['https://a/lessons/1-1.json', true],
    ['https://a/hanzi/%E6%82%A8.json', true],
    ['https://a/audio/manifest.json', false],
    ['https://a/help/intro.mp4', false],
    ['https://a/assets/index-abc.js', false],
  ])('%s -> %s', (url, want) => expect(isBookFile(url)).toBe(want))
})

describe('bookRevisions', () => {
  const abs = (p: string) => mediaKey(p, 'https://x.test/')
  it('maps every listed file to its revision by absolute URL', () => {
    const map = bookRevisions({ books: [
      { book: 1, files: [['audio/a.mp3', 'r1', 10], ['hanzi/好.json', 'r2', 5]] },
      { book: 2, files: [['lessons/2-1.json', 'r3', 7]] },
    ] }, abs)
    expect(map.get('https://x.test/audio/a.mp3')).toEqual({ rev: 'r1', bytes: 10 })
    expect(map.get('https://x.test/hanzi/%E5%A5%BD.json')?.rev).toBe('r2')
    expect(map.get('https://x.test/lessons/2-1.json')).toEqual({ rev: 'r3', bytes: 7 })
    expect(map.size).toBe(3)
  })
  it('ignores malformed input', () => {
    expect(bookRevisions(null, abs).size).toBe(0)
    expect(bookRevisions({ books: 'x' }, abs).size).toBe(0)
    expect(bookRevisions({ books: [{ files: [[1, 2], 'x', ['ok.mp3']] }] }, abs).size).toBe(0)
  })
})

describe('parseRange', () => {
  it('no header or an empty range is the whole file', () => {
    expect(parseRange(null, 100)).toBeNull()
    expect(parseRange('', 100)).toBeNull()
    expect(parseRange('bytes=-', 100)).toBeNull()
  })
  it('open and closed ranges', () => {
    expect(parseRange('bytes=0-', 100)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=0-1', 100)).toEqual({ start: 0, end: 1 }) // Safari's first probe
    expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
    expect(parseRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 })
  })
  it('suffix ranges', () => {
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 })
  })
  it('a start past the end is unsatisfiable', () => {
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable')
    expect(parseRange('bytes=50-40', 100)).toBe('unsatisfiable')
  })
})

describe('evictions', () => {
  it('nothing while within the limit', () => {
    expect(evictions({ a: { bytes: 5, used: 1 }, b: { bytes: 5, used: 2 } }, 10)).toEqual([])
  })
  it('least recently used first until within the limit', () => {
    const index = { a: { bytes: 4, used: 30 }, b: { bytes: 4, used: 10 }, c: { bytes: 4, used: 20 }, d: { bytes: 4, used: 40 } }
    expect(evictions(index, 8)).toEqual(['b', 'c'])
    expect(evictions(index, 12)).toEqual(['b'])
  })
  it('always keeps the most recently used file, even when it alone is over the limit', () => {
    expect(evictions({ old: { bytes: 1, used: 1 }, big: { bytes: 50, used: 2 } }, 10)).toEqual(['old'])
  })
  it('the limit is a few books of audio, not the whole catalogue', () => {
    expect(RUNTIME_MAX_BYTES).toBe(40 * 1024 * 1024)
    // Not a versioned app cache: app updates (sw.ts activate) only delete tct-* and workbox-* caches.
    expect(RUNTIME_MEDIA.startsWith('tct-') || RUNTIME_MEDIA.startsWith('workbox-')).toBe(false)
  })
})

describe('warmAllowed', () => {
  it('goes ahead when the browser says nothing (iPhone)', () => expect(warmAllowed(undefined)).toBe(true))
  it('skips Save-Data and 2G', () => {
    expect(warmAllowed({ saveData: true, effectiveType: '4g' })).toBe(false)
    expect(warmAllowed({ effectiveType: '2g' })).toBe(false)
    expect(warmAllowed({ effectiveType: 'slow-2g' })).toBe(false)
  })
  it('allows 3G and 4G', () => {
    expect(warmAllowed({ effectiveType: '3g' })).toBe(true)
    expect(warmAllowed({ effectiveType: '4g', saveData: false })).toBe(true)
  })
})

describe('Lru', () => {
  it('drops the least recently used beyond the limit, telling onEvict', () => {
    const evicted = vi.fn()
    const lru = new Lru<string, number>(2, evicted)
    lru.set('a', 1)
    lru.set('b', 2)
    expect(lru.get('a')).toBe(1) // a is now the most recent
    lru.set('c', 3)
    expect(evicted).toHaveBeenCalledWith('b', 2)
    expect(lru.keys()).toEqual(['a', 'c'])
    expect(lru.size).toBe(2)
  })
  it('re-setting a key refreshes it without evicting; delete removes', () => {
    const evicted = vi.fn()
    const lru = new Lru<string, number>(2, evicted)
    lru.set('a', 1)
    lru.set('b', 2)
    lru.set('a', 9)
    expect(evicted).not.toHaveBeenCalled()
    expect(lru.keys()).toEqual(['b', 'a'])
    expect(lru.delete('b')).toBe(true)
    expect(lru.has('b')).toBe(false)
    expect(lru.get('missing')).toBeUndefined()
  })
})

describe('waitForDownload', () => {
  it('a whole-file request waits for the one download', () => {
    expect(waitForDownload(false, 800_000)).toBe(true)
    expect(waitForDownload(false, undefined)).toBe(true)
  })
  it('a byte range of a small file (word clip) waits; of a big or unknown file goes to the network meanwhile', () => {
    expect(waitForDownload(true, 11_232)).toBe(true)
    expect(waitForDownload(true, WAIT_MAX_BYTES)).toBe(true)
    expect(waitForDownload(true, WAIT_MAX_BYTES + 1)).toBe(false)
    expect(waitForDownload(true, 807_037)).toBe(false)
    expect(waitForDownload(true, undefined)).toBe(false)
  })
})
