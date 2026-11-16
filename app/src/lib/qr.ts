// QR codes for group invite links (components/lbParts.tsx CodePanel "Show QR code"). The encoder is qrcode-generator
// (Kazuhiko Arase, MIT; credited in lib/credits.ts), loaded only when a QR code is first shown. Drawing is ours and pure:
// the matrix becomes one SVG path (no HTML strings, nothing injected), always dark modules on white with the 4-module quiet
// zone the standard asks for, so phone cameras read it in light and dark mode alike.

/** Dark (true) or light modules, row by row. */
export type QrMatrix = boolean[][]

/** Error correction M: about 15% of the code can be damaged (a glare, a finger) and it still scans. */
export async function qrMatrix(text: string): Promise<QrMatrix> {
  const { default: qrcode } = await import('qrcode-generator')
  const qr = qrcode(0, 'M')
  qr.addData(text, 'Byte')
  qr.make()
  const n = qr.getModuleCount()
  return Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => qr.isDark(r, c)))
}

/** The QR standard's quiet zone: 4 light modules around the code. */
export const QUIET = 4

/** One SVG path drawing every dark module as a 1x1 square, offset by the quiet zone; runs on a row are merged. */
export function qrPath(m: QrMatrix, quiet = QUIET): string {
  let d = ''
  m.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      if (!row[c]) continue
      let len = 1
      while (c + len < row.length && row[c + len]) len++
      d += `M${c + quiet} ${r + quiet}h${len}v1h-${len}z`
      c += len - 1
    }
  })
  return d
}

/** The whole picture's side, in modules (code plus quiet zone on both sides). */
export const qrSize = (m: QrMatrix, quiet = QUIET): number => m.length + 2 * quiet

/** A PNG of the code (for saving or printing): `scale` pixels per module. Browser only. */
export async function qrPng(m: QrMatrix, scale = 12): Promise<Blob | null> {
  const side = qrSize(m) * scale
  const canvas = document.createElement('canvas')
  canvas.width = side
  canvas.height = side
  const g = canvas.getContext('2d')
  if (!g) return null
  g.fillStyle = '#fff'
  g.fillRect(0, 0, side, side)
  g.fillStyle = '#000'
  m.forEach((row, r) => row.forEach((dark, c) => { if (dark) g.fillRect((c + QUIET) * scale, (r + QUIET) * scale, scale, scale) }))
  return new Promise((res) => canvas.toBlob((b) => res(b), 'image/png'))
}
