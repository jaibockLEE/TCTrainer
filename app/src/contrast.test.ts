/// <reference types="node" />
// A03/A04/A05: the colour tokens in index.css pass WCAG AA (4.5:1 for text, 3:1 for graphics) in the light and the dark theme.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { contrast, mix, themeTokens } from './lib/contrast'

const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'index.css'), 'utf8')
const themes = themeTokens(css)

describe.each(['light', 'dark'] as const)('colour tokens, %s theme', (name) => {
  const t = themes[name]
  const backgrounds = ['--bg', '--surface', '--surface-2']
  const ratio = (fg: string, bg: string | [number, number, number]) => contrast(t[fg], typeof bg === 'string' && bg.startsWith('--') ? t[bg] : (bg as string))

  it('primary buttons: button text on the button colour is at least 4.5:1', () => {
    expect(ratio('--accent-text', '--accent-bg')).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['--text', '--muted', '--accent', '--learned', '--easy', '--hard', '--good', '--again'])('%s text is at least 4.5:1 on every surface', (token) => {
    for (const bg of backgrounds) expect(ratio(token, bg), `${token} on ${bg}`).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['--tone-1', '--tone-2', '--tone-3', '--tone-4', '--tone-5'])('pinyin colour %s is at least 4.5:1 on every surface', (token) => {
    for (const bg of backgrounds) expect(ratio(token, bg), `${token} on ${bg}`).toBeGreaterThanOrEqual(4.5)
  })

  it('the "learning" status chip text is at least 4.5:1 on its chip', () => {
    expect(ratio('--hard', '--surface-2')).toBeGreaterThanOrEqual(4.5)
  })

  it('muted note text on the guided-lesson feedback sheets is at least 4.5:1', () => {
    const note = mix(t['--muted'], 0.6, t['--text']) // .gl-sheet-note
    for (const status of ['--again', '--good']) {
      const sheet = mix(t[status], 0.14, t['--bg']) // .gl-sheet-right / .gl-sheet-wrong
      expect(contrast(note, sheet), `note on ${status} sheet`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('progress segments are at least 3:1 against the bar track', () => {
    expect(ratio('--mastered', '--surface-2')).toBeGreaterThanOrEqual(3)
    expect(ratio('--learned', '--surface-2')).toBeGreaterThanOrEqual(3)
    expect(ratio('--started-edge', '--surface-2')).toBeGreaterThanOrEqual(3)
  })
})
