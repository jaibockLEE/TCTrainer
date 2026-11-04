// "Today's goal" as a slide of the Home strip: content, launchers, live update, a met goal that stays met, Settings link, layout.
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, newPage, putStore, wait } from './harness.mjs'

const goTo = async (p, n) => {
  await p.$eval('.car-track', (t, n) => { t.style.scrollBehavior = 'auto'; t.scrollLeft = n * t.clientWidth }, n)
  await wait(300)
}
const slide = (p) => p.$eval('.car-slide[data-slide="goal"]', (e) => ({
  complete: e.querySelector('.goal-slide')?.getAttribute('data-complete'),
  summary: e.querySelector('[data-testid="goal-summary"]')?.innerText.replace(/\s+/g, ' ').trim(),
  steps: [...e.querySelectorAll('[data-step]')].map((s) => ({ id: s.getAttribute('data-step'), done: s.getAttribute('data-done') })),
  metCheck: !!e.querySelector('.goal-met-check'),
  text: e.innerText.replace(/\s+/g, ' '),
}))
const dateKey = (p) => p.evaluate(() => { const d = new Date(); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}` })
const ping = (p) => p.evaluate(() => window.dispatchEvent(new Event('tctrainer:xp-changed')))
const ready = async (p) => {
  await p.waitForSelector('.home[data-ready]', { timeout: 10000 })
  await p.waitForSelector('.car-slide[data-slide="goal"] [data-step]', { timeout: 8000 })
}

export async function goalSlide() {
  console.log('\n== Home: Today\'s goal slide in the strip ==')
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: 'HGS', reduceMotion: false })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await ready(page)

  const s0 = await slide(page)
  check('goal slide: heading, the three parts in order (reviews, speak/write/lesson, answers), speak/write and answers not done, goal not met', /Today's goal/.test(s0.text) && s0.steps.map((s) => s.id).join() === 'reviews,recall,answers' && s0.steps[1].done === 'false' && s0.steps[2].done === 'false' && s0.complete === 'false', JSON.stringify(s0))
  check('goal slide: a progress line like "N of 3 parts done" and no pressure copy', /^\d of 3 parts done/.test(s0.summary ?? '') && !/lose|lost|miss|hurry|ends in|expire/i.test(s0.text), s0.summary ?? '')
  await goTo(page, 1)
  const ui = await page.evaluate(() => {
    const e = document.querySelector('.car-slide[data-slide="goal"]')
    const c = e.querySelector('.goal-slide').getBoundingClientRect()
    return {
      go: [...e.querySelectorAll('.goal-actions button')].map((b) => ({ t: b.textContent.trim(), h: Math.round(b.getBoundingClientRect().height), inside: b.getBoundingClientRect().left >= c.left && b.getBoundingClientRect().right <= c.right + 1 })),
      change: Math.round(e.querySelector('.goal-change')?.getBoundingClientRect().height ?? 0),
      list: e.querySelector('.goal-steps')?.getAttribute('aria-label'),
    }
  })
  check('goal slide launchers: Review due words (or Nothing due), Speaking and Writing, all 44px; "Change goal" 44px; the list is labelled', ui.go.length === 3 && /^(Review due words \(\d+\)|Nothing due)$/.test(ui.go[0].t) && ui.go[1].t === 'Speaking' && ui.go[2].t === 'Writing' && ui.go.every((b) => b.h >= 43.5 && b.inside) && ui.change >= 43.5 && !!ui.list, JSON.stringify(ui))
  await page.screenshot({ path: resolve(ARTIFACTS, 'home-goal-slide-light-390.png') })

  // live: the event every answer fires refreshes the slide; no reload
  const date = await dateKey(page)
  await putStore(page, 'days', { date, answers: { recognition: 20 }, finished: [] })
  await ping(page)
  await page.waitForFunction(() => document.querySelector('[data-step="answers"]')?.getAttribute('data-done') === 'true', { timeout: 5000 }).catch(() => {})
  const s1 = await slide(page)
  check('live update: after answers are recorded the "answers" part turns done without a reload, and the count moves', s1.steps[2].done === 'true' && s1.complete === 'false' && /^2 of 3 parts done/.test(s1.summary ?? ''), JSON.stringify(s1))
  await putStore(page, 'days', { date, answers: { recognition: 20, speaking: 10 }, finished: [] })
  await ping(page)
  await page.waitForFunction(() => document.querySelector('.goal-slide')?.getAttribute('data-complete') === 'true', { timeout: 5000 }).catch(() => {})
  const s2 = await slide(page)
  check('goal met: a check, "Goal met" and a calm line, all three parts ticked', s2.complete === 'true' && /^Goal met/.test(s2.summary ?? '') && s2.metCheck && s2.steps.every((s) => s.done === 'true'), JSON.stringify(s2))
  await page.screenshot({ path: resolve(ARTIFACTS, 'home-goal-met-slide-light-390.png') })
  // a met goal never flips back: counts wiped, the card (and the saved complete day) still say met
  await putStore(page, 'days', { date, answers: {}, finished: [], rule: 2, complete: true })
  await ping(page)
  await wait(500)
  check('a met goal stays "Goal met" even when the counts behind it change', (await slide(page)).complete === 'true')
  await page.reload({ waitUntil: 'networkidle0' })
  await ready(page)
  const s3 = await slide(page)
  check('and after a reload the saved complete day still shows "Goal met"', s3.complete === 'true' && /^Goal met/.test(s3.summary ?? ''), JSON.stringify(s3))
  check('the streak chip stays in the header, once', await page.evaluate(() => document.querySelectorAll('header.top .streak-chip').length === 1 && !document.querySelector('.carousel .streak-chip')))

  // launcher
  await goTo(page, 1)
  await page.click('.goal-actions [data-go="speaking"]')
  await page.waitForFunction(() => !document.querySelector('.carousel'), { timeout: 10000 }).catch(() => {})
  check('Speaking on the goal slide starts the Speaking exercise (Home is left for the session)', await page.evaluate(() => !document.querySelector('.carousel') && /Speaking/.test(document.body.innerText)))
  await page.close()

  // Change goal opens Settings at the daily goal picker
  const q = await newPage(ctx, { tag: 'HGS2' })
  await q.goto(env.base + '/', { waitUntil: 'networkidle0' })
  await ready(q)
  await goTo(q, 1)
  await q.click('.goal-change')
  await q.waitForSelector('#settings-daily-goal', { timeout: 5000 })
  await wait(300)
  check('"Change goal" opens Settings with the Daily goal picker focused and in view', await q.evaluate(() => { const el = document.getElementById('settings-daily-goal'); const r = el.getBoundingClientRect(); return document.activeElement === el && r.top >= 0 && r.bottom <= innerHeight }))
  await q.close()

  // layout: 320 and 390, light and dark, reduced motion, in progress and met
  for (const w of [320, 390]) {
    for (const scheme of ['light', 'dark']) {
      for (const met of [false, true]) {
        const label = `${w}px (${scheme}${met ? ', met' : ''})`
        const p = await newPage(ctx, { tag: `HGS${w}${scheme}${met ? 'm' : ''}`, width: w, height: 700, scheme })
        await p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }])
        await p.goto(env.base + '/', { waitUntil: 'networkidle0' })
        await ready(p)
        const d = await dateKey(p)
        await putStore(p, 'days', met ? { date: d, answers: { recognition: 20, speaking: 10 }, finished: [], rule: 2, complete: true } : { date: d, answers: { recognition: 3 }, finished: [] })
        await p.reload({ waitUntil: 'networkidle0' })
        await ready(p)
        await goTo(p, 1)
        check(`goal slide at ${label}: no page overflow, text and buttons inside the card, no clipped text, buttons 44px`, await p.evaluate(() => {
          const c = document.querySelector('.goal-slide').getBoundingClientRect()
          const inside = [...document.querySelectorAll('.goal-slide li, .goal-slide button, .goal-slide .goal-summary')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= c.left - 1 && r.right <= c.right + 1 })
          const noClip = [...document.querySelectorAll('.goal-step-text, .goal-summary')].every((e) => e.scrollWidth <= e.clientWidth + 1)
          return document.documentElement.scrollWidth <= window.innerWidth && inside && noClip && [...document.querySelectorAll('.goal-actions button, .goal-change')].every((b) => b.getBoundingClientRect().height >= 43.5)
        }))
        check(`goal slide at ${label}: with reduced motion the strip does not animate its scrolling and the bar does not transition`, (await p.$eval('.car-track', (t) => getComputedStyle(t).scrollBehavior)) === 'auto' && (await p.$eval('.goal-slide .goal-step-bar span', (s) => getComputedStyle(s).transitionDuration)) === '0s')
        if (!met) await p.screenshot({ path: resolve(ARTIFACTS, `home-goal-slide-${scheme}-${w}.png`) })
        await p.close()
      }
    }
  }
  await ctx.close()
}
