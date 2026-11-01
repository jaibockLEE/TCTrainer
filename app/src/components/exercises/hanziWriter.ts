// Shared Hanzi Writer setup for the Writing exercise and the guided-lesson writing step.
// Exports: loadStrokes, css, WRITER_PADDING, writerSize, createWriter.
import HanziWriter, { type CharacterJson } from 'hanzi-writer'

const strokeCache = new Map<string, Promise<CharacterJson>>()

/** Stroke data for one character from public/hanzi (cached; rejects when it is not available, e.g. offline). */
export function loadStrokes(char: string): Promise<CharacterJson> {
  if (!strokeCache.has(char)) {
    strokeCache.set(char, fetch(`${import.meta.env.BASE_URL}hanzi/${encodeURIComponent(char)}.json`).then((r) => {
      if (!r.ok) throw new Error(`No stroke data for ${char}`)
      return r.json()
    }))
  }
  return strokeCache.get(char)!
}

/** A CSS custom property of the document root, resolved (colours follow the light/dark theme). */
export const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

export const WRITER_PADDING = 8

/** A colour between two #rrggbb theme colours (t = 0 gives a, 1 gives b); falls back to a. */
export function mixHex(a: string, b: string, t: number): string {
  const rgb = (h: string) => (/^#[0-9a-f]{6}$/i.test(h) ? [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) : null)
  const x = rgb(a); const y = rgb(b)
  if (!x || !y) return a
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')
}

/** The writing square: the container's width, at most 300 px. */
export const writerSize = (el: HTMLElement) => Math.min(el.clientWidth, 300)

/**
 * One Hanzi Writer in `el`. `onMissing` is called when the character's stroke data cannot be loaded.
 * `outline` shows the guide strokes behind the learner's writing.
 */
export function createWriter(el: HTMLElement, char: string, opts: { size: number; outline: boolean; outlineColor?: string; onMissing?: (c: string) => void }): HanziWriter {
  return HanziWriter.create(el, char, {
    width: opts.size,
    height: opts.size,
    padding: WRITER_PADDING,
    showCharacter: false,
    showOutline: opts.outline,
    strokeColor: css('--text'),
    outlineColor: opts.outlineColor ?? css('--border'),
    drawingColor: css('--text'),
    highlightColor: css('--tone-4'),
    drawingWidth: 24,
    charDataLoader: (c, onLoad, onError) => {
      loadStrokes(c).then(onLoad, (e) => {
        onError(e)
        opts.onMissing?.(c)
      })
    },
  })
}
