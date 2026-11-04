// Help and guides: the page lists every guide of public/help/guides.json (written by `npm run guides`), each video has a captions
// track and no autoplay, every PDF/video/caption/poster link answers 200, the text steps are there, the entry points work, and the
// layout holds at 320/390 in light and dark. Offline the text stays and the videos give way to a note.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ARTIFACTS, DIST, check, env, errors, newPage, openSettings, setScheme, wait } from './harness.mjs'

const manifest = () => JSON.parse(readFileSync(resolve(DIST, 'help/guides.json'), 'utf8'))
const tab = (page, label) => page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label)
const openFromSettings = async (page) => {
  await openSettings(page, 'Help and about')
  await page.waitForFunction(() => [...document.querySelectorAll('.settings .settings-row-title')].some((b) => b.textContent.trim() === 'Help and guides'), { timeout: 5000 })
  await page.evaluate(() => [...document.querySelectorAll('.settings .settings-row')].find((b) => b.querySelector('.settings-row-title')?.textContent.trim() === 'Help and guides').click())
  await page.waitForSelector('section.help .help-guide', { timeout: 8000 })
}

export async function help() {
  console.log('\n== Help: guides list, videos with captions, PDF links, entry points, layout, offline ==')
  const m = manifest()
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length
  const page = await newPage(ctx, { tag: 'HELP' })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  // Accounts are off here (no /api): the welcome screen never shows, and these checks are about Help only.
  page.on('request', (req) => { if (new URL(req.url()).pathname === '/api/config') req.respond({ status: 200, contentType: 'application/json', body: '{"accounts":false,"leaderboard":false}' }); else if (new URL(req.url()).pathname.startsWith('/api/')) req.respond({ status: 404, contentType: 'application/json', body: '{}' }); else req.continue() })
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}') } catch { /* ignore */ } })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })

  check('the manifest has guides, each with steps and a PDF', m.guides.length >= 1 && m.guides.every((g) => g.steps.length > 0 && g.pdf.startsWith('/help/pdf/')), String(m.guides.length))

  // ---- entry points ---------------------------------------------------------------------------------------
  await page.waitForSelector('.home[data-ready], .home', { timeout: 8000 })
  const headerHelp = await page.evaluate(() => { const b = document.querySelector('header.top .help-link'); const r = b?.getBoundingClientRect(); return b ? { text: b.textContent.trim(), h: Math.round(r.height), w: Math.round(r.width) } : null })
  check('Study header has a visible "Help" button, at least 44px', headerHelp?.text === 'Help' && headerHelp.h >= 44 && headerHelp.w >= 44, JSON.stringify(headerHelp))
  await page.click('header.top .help-link')
  await page.waitForSelector('section.help .help-guide', { timeout: 8000 })
  check('the Study "Help" button opens the Help page', await page.$eval('section.help h2', (h) => h.textContent === 'Help and guides'))
  check('the tab bar stays and Settings is the highlighted tab on the Help page', await page.evaluate(() => document.querySelector('nav.tabs button.active')?.textContent === 'Settings'))
  await page.evaluate(() => document.querySelector('.help-back').click())
  await page.waitForSelector('.home', { timeout: 5000 })
  check('Back returns to Study', await page.evaluate(() => !document.querySelector('section.help') && !!document.querySelector('.home')))
  await openFromSettings(page)
  check('Settings > "Help and guides" opens the Help page', true)

  // ---- the list ---------------------------------------------------------------------------------------------
  const view = await page.evaluate(() => [...document.querySelectorAll('.help-guide')].map((a) => ({
    title: a.querySelector('h3')?.textContent,
    steps: [...a.querySelectorAll('.help-steps li')].map((l) => l.querySelector('.help-step-text')?.textContent),
    video: (() => { const v = a.querySelector('video'); return v ? { controls: v.controls, autoplay: v.autoplay, preload: v.getAttribute('preload'), poster: v.getAttribute('poster'), src: v.querySelector('source')?.getAttribute('src'), tracks: [...v.querySelectorAll('track')].map((t) => ({ kind: t.kind, src: t.getAttribute('src'), def: t.default })) } : null })(),
    pdf: a.querySelector('a.help-pdf')?.getAttribute('href'),
    pdfDownload: a.querySelector('a.help-pdf')?.hasAttribute('download'),
  })))
  check('the page lists every guide in the manifest, in order', JSON.stringify(view.map((v) => v.title)) === JSON.stringify(m.guides.map((g) => g.title)), view.map((v) => v.title).join(' | '))
  check('every guide shows all its text steps (usable without playing the video)', view.every((v, i) => JSON.stringify(v.steps) === JSON.stringify(m.guides[i].steps.map((s) => s.text))))
  const withVideo = m.guides.filter((g) => g.video)
  check('guides with a video show a <video controls preload=none poster>, never autoplay', withVideo.length >= 1 && view.every((v, i) => !m.guides[i].video || (v.video && v.video.controls && !v.video.autoplay && v.video.preload === 'none' && v.video.poster === m.guides[i].video.poster && v.video.src === m.guides[i].video.src)), JSON.stringify(view.map((v) => v.video)).slice(0, 300))
  check('every video has a default English captions track', view.every((v) => !v.video || (v.video.tracks.length === 1 && v.video.tracks[0].kind === 'captions' && v.video.tracks[0].def)))
  check('every guide has a "Download PDF" link; the page has the booklets too', view.every((v, i) => v.pdf === m.guides[i].pdf && v.pdfDownload) && (await page.$$eval('.help-booklets a.help-pdf', (a) => a.length)) === m.booklets.length)

  // ---- every file the page points at is served ---------------------------------------------------------------
  const urls = [...new Set([...m.guides.flatMap((g) => [g.pdf, g.video?.src, g.video?.captions, g.video?.poster]), ...m.booklets.map((b) => b.pdf)].filter(Boolean))]
  const statuses = await page.evaluate(async (urls) => Promise.all(urls.map(async (u) => { const r = await fetch(u, { method: 'HEAD' }); return [u, r.status, r.headers.get('content-type')] })), urls)
  check('every PDF, video, captions file and poster answers 200 with the right type', statuses.every(([u, s, t]) => s === 200 && (u.endsWith('.pdf') ? /pdf/.test(t) : u.endsWith('.mp4') ? /video\/mp4/.test(t) : u.endsWith('.vtt') ? /text\/vtt/.test(t) : /image/.test(t))), JSON.stringify(statuses.filter(([, s]) => s !== 200)))
  const vtt = await page.evaluate(async (u) => (await fetch(u)).text(), withVideo[0].video.captions)
  check('a captions file is WebVTT with one cue per step', vtt.startsWith('WEBVTT') && (vtt.match(/-->/g) ?? []).length === withVideo[0].steps.length, `${(vtt.match(/-->/g) ?? []).length} cues vs ${withVideo[0].steps.length} steps`)

  // ---- layout -----------------------------------------------------------------------------------------------------
  for (const [w, scheme] of [[320, 'light'], [390, 'light'], [320, 'dark'], [390, 'dark']]) {
    await page.setViewport({ width: w, height: 800, isMobile: true })
    await setScheme(page, scheme)
    await wait(150)
    const lay = await page.evaluate(() => {
      const d = document.documentElement
      const small = [...document.querySelectorAll('section.help a, section.help button, section.help summary')].filter((e) => e.getBoundingClientRect().height < 43.5 && e.getBoundingClientRect().height > 0).map((e) => e.textContent.trim().slice(0, 30))
      const wide = [...document.querySelectorAll('section.help *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => e.className || e.tagName)
      const fs = parseFloat(getComputedStyle(document.querySelector('.help-step-text')).fontSize)
      return { sw: d.scrollWidth, iw: innerWidth, small, wide, fs }
    })
    check(`${w}px ${scheme}: no horizontal overflow, targets >= 44px, step text >= 17px`, lay.sw <= lay.iw && lay.small.length === 0 && lay.wide.length === 0 && lay.fs >= 17, JSON.stringify(lay))
    if (w === 390) await page.screenshot({ path: resolve(ARTIFACTS, `help-${scheme}-390.png`), fullPage: false })
  }
  await page.setViewport({ width: 390, height: 844, isMobile: true })
  await setScheme(page, 'light')

  check('no console or page errors before the offline checks', errors.length === errors0, errors.slice(errors0).join(' | ').slice(0, 300))

  // ---- offline: text stays, videos give way ---------------------------------------------------------------------
  await page.evaluate(() => document.querySelector('.help-back').click())
  await page.waitForSelector('.settings-page-help') // Back returns to where Help was opened from: Settings > Help and about
  await page.setOfflineMode(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await openFromSettings(page)
  const off = await page.evaluate(() => ({ videos: document.querySelectorAll('video').length, steps: document.querySelectorAll('.help-steps li').length, note: !!document.querySelector('.help-offline') }))
  check('offline: the remembered steps still show, videos are replaced by a note', off.videos === 0 && off.steps === m.guides.reduce((n, g) => n + g.steps.length, 0) && off.note, JSON.stringify(off))
  // The failed network fetch of guides.json is the point of this step, not an app error.
  for (let i = errors.length - 1; i >= errors0; i--) if (/ERR_INTERNET_DISCONNECTED|Failed to (load resource|fetch)|net::/.test(errors[i])) errors.splice(i, 1)
  await page.setOfflineMode(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))

  await ctx.close()
}
