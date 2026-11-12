// Home layout: every top-level card in the Study column shares one left/right edge (and so one width and centre), at phone and desktop widths, light and dark.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, newPage, seedReturning } from './harness.mjs'

/** Edges of each top-level block of .home, plus the strip's slides and the page-level overflow. */
export const measureHome = (page) => page.evaluate(() => {
  const r = (e) => { const b = e.getBoundingClientRect(); return { top: +b.top.toFixed(2), bottom: +b.bottom.toFixed(2), left: +b.left.toFixed(2), right: +b.right.toFixed(2), width: +b.width.toFixed(2), h: Math.round(b.height) } }
  const home = document.querySelector('.home')
  const name = (e) => String(e.className).split(/\s+/).find((c) => ['xp-card', 'carousel', 'review-panel', 'today', 'study-tabs'].includes(c)) || String(e.className).split(/\s+/)[0] || e.tagName.toLowerCase()
  // Study is three sub-tabs; to compare every card's edges, the panels are shown together for the measurement only.
  const panels = [...home.querySelectorAll(':scope > .study-panel')]
  const hidden = panels.map((p) => p.hidden)
  panels.forEach((p) => { p.hidden = false })
  const blocks = [...home.children].flatMap((e) => (e.classList.contains('study-panel') ? [...e.children] : [e]))
  const cards = blocks.filter((e) => e.getBoundingClientRect().height > 0).map((e) => ({ name: name(e), panel: e.closest('.study-panel')?.id ?? 'top', ...r(e) }))
  const track = document.querySelector('.car-track')
  const slides = [...document.querySelectorAll('.car-slide')].map((e) => ({ kind: e.getAttribute('data-slide'), ...r(e), card: r(e.firstElementChild) }))
  const nav = document.querySelector('.car-nav')
  const out = { vw: window.innerWidth, scrollW: document.documentElement.scrollWidth, home: r(home), cards, track: track && r(track), slides, nav: nav && r(nav) }
  panels.forEach((p, i) => { p.hidden = hidden[i] })
  return out
})

const WIDTHS = [320, 390, 430, 1280]

/** Gaps between consecutive cards on the same Study panel (the panels take turns on screen, so only gaps inside one count). */
export const panelGaps = (cards) => cards.slice(1).map((c, i) => [cards[i], c]).filter(([a, b]) => a.panel === b.panel).map(([a, b]) => Math.round(b.top - a.bottom))

/** Left and right edges of every card (and the strip's track) must agree to within half a pixel. */
export function sameEdges(m) {
  const edges = [...m.cards, ...(m.track ? [{ name: 'car-track', ...m.track }] : [])]
  const l = Math.min(...edges.map((c) => c.left)); const rr = Math.max(...edges.map((c) => c.right))
  return edges.every((c) => Math.abs(c.left - l) <= 0.5 && Math.abs(c.right - rr) <= 0.5)
}

export async function homeLayout({ widths = WIDTHS } = {}) {
  console.log('\n== Home: every card shares one column (identical left/right edges) ==')
  for (const scheme of ['light', 'dark']) {
    for (const w of widths) {
      const ctx = await env.browser.createBrowserContext() // fresh storage each time: the first-time view is measured before the learner is seeded
      const p = await newPage(ctx, { tag: `HL${w}${scheme}`, width: w, height: w > 1000 ? 900 : 800, scheme })
      await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }])
      await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
      await p.waitForSelector('.home[data-ready]', { timeout: 10000 })
      await p.waitForSelector('.car-slide[data-slide="goal"] [data-step]', { timeout: 8000 }).catch(() => {})
      await p.waitForSelector('#home-lessons', { timeout: 5000 })
      // A brand-new user: XP box, strip and lessons only, in one column with no gap larger than the others.
      const f = await measureHome(p)
      check(`Home at ${w}px (${scheme}), first-time: the Study tabs, xp box, strip and lessons, sharing identical edges, no sideways scroll`, f.cards.map((c) => c.name).join() === 'study-tabs,xp-card,carousel,panel' && sameEdges(f) && f.scrollW <= f.vw, JSON.stringify(f.cards.map((c) => [c.name, c.left, c.right])))
      check(`Home at ${w}px (${scheme}), first-time: stacked cards leave no empty gap`, panelGaps(f.cards).every((g) => g >= 0 && g <= 24), JSON.stringify(f.cards.map((c) => [c.name, c.top, c.bottom])))
      await seedReturning(p)
      await p.waitForSelector('#home-lessons', { timeout: 5000 })
      const m = await measureHome(p)
      if (process.env.E2E_SHOTS) await p.screenshot({ path: resolve(ARTIFACTS, `home-layout-${scheme}-${w}.png`), fullPage: true })
      if (process.env.E2E_VERBOSE) console.log('M ' + JSON.stringify(m))
      const slidesOk = m.slides.every((s, i) => Math.abs(s.left - (m.track.left + i * m.track.width)) <= 0.5 && Math.abs(s.width - m.track.width) <= 0.5 && Math.abs(s.card.left - s.left) <= 0.5 && Math.abs(s.card.right - s.right) <= 0.5)
      check(`Home at ${w}px (${scheme}), returning: the Study tabs, xp box, strip, review, practice by skill and lessons share identical left/right edges`, m.cards.map((c) => c.name).join() === 'study-tabs,xp-card,carousel,review-panel,today,panel' && sameEdges(m), JSON.stringify(m.cards.map((c) => [c.name, c.left, c.right])))
      check(`Home at ${w}px (${scheme}): the strip's slides are exactly the track width, nothing peeks, and the page does not overflow sideways`, slidesOk && m.scrollW <= m.vw, JSON.stringify({ track: m.track, slides: m.slides.map((s) => [s.kind, s.left, s.width, s.card.width]), scrollW: m.scrollW }))
      check(`Home at ${w}px (${scheme}), returning: no empty gap between cards`, panelGaps(m.cards).every((g) => g >= 0 && g <= 24), JSON.stringify(m.cards.map((c) => [c.name, c.top, c.bottom])))
      await p.close()
      await ctx.close()
    }
  }
}
