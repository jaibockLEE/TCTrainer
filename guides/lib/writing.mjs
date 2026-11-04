// Draws a character stroke by stroke on the app's writing square, like a finger would (real pointer events), using the stroke
// medians the app itself ships (public/hanzi). Same geometry as e2e/lib/write.mjs.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { APP } from './env.mjs'
import { sleep } from './stage.mjs'

const PAD = 8
const STEP = 9

export async function traceChar(h, char, { strokes = Infinity } = {}) {
  const med = JSON.parse(readFileSync(resolve(APP, 'public/hanzi', `${char}.json`), 'utf8')).medians.slice(0, strokes)
  const { page } = h
  for (const m of med) {
    const g = await page.evaluate((pad) => {
      const box = document.querySelector('.write-box')
      const svg = box.querySelector('svg')
      const r = svg.getBoundingClientRect()
      const scale = (r.width - 2 * pad) / 1024
      return { left: r.left, top: r.top, size: r.width, scale, xOff: pad, yOff: 124 * scale + pad }
    }, PAD)
    const raw = m.map(([x, y]) => ({ x: g.left + x * g.scale + g.xOff, y: g.top + g.size - g.yOff - y * g.scale }))
    const pts = [raw[0]]
    for (let i = 1; i < raw.length; i++) {
      const a = raw[i - 1], b = raw[i]
      const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / STEP))
      for (let k = 1; k <= n; k++) pts.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
    }
    await page.evaluate((x, y) => window.__g.point(x, y), pts[0].x, pts[0].y)
    await h.hold(250)
    await page.mouse.move(pts[0].x, pts[0].y)
    await page.mouse.down()
    for (const p of pts.slice(1)) {
      await page.mouse.move(p.x, p.y)
      await page.evaluate((x, y) => window.__g.point(x, y), p.x, p.y)
      await sleep(h.video ? 16 : 0)
    }
    await page.mouse.up()
    await page.evaluate(() => window.__g.tapped(-100, -100))
    await sleep(h.video ? 250 : 40)
  }
}
