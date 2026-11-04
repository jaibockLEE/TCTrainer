// WCAG 2 contrast maths for the colour tokens in index.css (used by contrast.test.ts, which keeps both themes at AA).

export type Rgb = [number, number, number]

/** "#rgb" or "#rrggbb" to 0..255 channels. */
export function parseHex(hex: string): Rgb {
  let h = hex.trim().replace(/^#/, '')
  if (h.length === 3) h = [...h].map((c) => c + c).join('')
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`not a hex colour: ${hex}`)
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb
}

const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }

/** Relative luminance (WCAG 2.x). */
export function luminance([r, g, b]: Rgb): number {
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** Contrast ratio of two colours, 1..21. Accepts hex strings or channel triples. */
export function contrast(a: string | Rgb, b: string | Rgb): number {
  const x = luminance(typeof a === 'string' ? parseHex(a) : a)
  const y = luminance(typeof b === 'string' ? parseHex(b) : b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** CSS `color-mix(in srgb, a p%, b)` for two opaque colours. */
export function mix(a: string | Rgb, p: number, b: string | Rgb): Rgb {
  const x = typeof a === 'string' ? parseHex(a) : a
  const y = typeof b === 'string' ? parseHex(b) : b
  return x.map((v, i) => Math.round(v * p + y[i] * (1 - p))) as Rgb
}

/** `--name: value;` declarations of one CSS block. */
function declarations(block: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim()
  return out
}

/** Custom properties of the light theme (`:root`) and of the dark theme (light plus the prefers-color-scheme: dark overrides). */
export function themeTokens(css: string): { light: Record<string, string>; dark: Record<string, string> } {
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const root = /:root\s*\{([^}]*)\}/.exec(noComments)
  const dark = /@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([^}]*)\}/.exec(noComments)
  if (!root || !dark) throw new Error('index.css: :root or its dark override not found')
  const light = declarations(root[1])
  return { light, dark: { ...light, ...declarations(dark[1]) } }
}
