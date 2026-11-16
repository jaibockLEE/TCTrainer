import { describe, expect, it } from 'vitest'
import { QUIET, qrMatrix, qrPath, qrSize } from './qr'

describe('invite QR codes', () => {
  it('encodes an invite link in a square code with finder patterns in three corners', async () => {
    const m = await qrMatrix('https://tctrainer.app/#join=37UZMGSY')
    const n = m.length
    expect(n).toBeGreaterThanOrEqual(21)
    expect(m.every((row) => row.length === n)).toBe(true)
    // Finder pattern: a dark 7x7 ring with a dark 3x3 centre, at top-left, top-right and bottom-left.
    const finder = (r0: number, c0: number) => [0, 6].every((i) => [0, 1, 2, 3, 4, 5, 6].every((j) => m[r0 + i][c0 + j] && m[r0 + j][c0 + i])) && m[r0 + 3][c0 + 3] && !m[r0 + 1][c0 + 1]
    expect(finder(0, 0) && finder(0, n - 7) && finder(n - 7, 0)).toBe(true)
  })
  it('draws dark modules as merged squares inside the quiet zone', () => {
    const m = [[true, true, false], [false, true, false], [false, false, false]]
    expect(qrPath(m)).toBe(`M${QUIET} ${QUIET}h2v1h-2zM${QUIET + 1} ${QUIET + 1}h1v1h-1z`)
    expect(qrSize(m)).toBe(3 + 2 * QUIET)
  })
})
