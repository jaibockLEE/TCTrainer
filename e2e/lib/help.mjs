// Help and guides: the page is a LIST of guides (booklets first); a row opens that guide's own page (video with a captions track and no
// autoplay, Download PDF, numbered steps, Next guide); Back to Help, the browser Back and the entry points work; the layout holds at
// 320/390 in light and dark. Offline the text stays and the videos give way to a note.
//
// The generated media (mp4, vtt, posters, PDFs) is NOT in git or in the CI build (it is a release asset copied in at deploy), so this
// suite answers every /help/* media request from the tiny placeholders in e2e/fixtures/help. It tests the page, not the media; the
// manifest (app/public/help/guides.json) is the real one.
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { ARTIFACTS, DIST, ROOT, check, env, errors, nap, newPage, openSettings, setScheme, wait } from './harness.mjs'
import { installFake } from './board.mjs'

const manifest = () => JSON.parse(readFileSync(resolve(DIST, 'help/guides.json'), 'utf8'))
const FIX = resolve(ROOT, 'fixtures/help')
const fixture = (pathname) => {
  if (pathname.endsWith('.mp4')) return ['video.mp4', 'video/mp4']
  if (pathname.endsWith('.vtt')) return ['captions.vtt', 'text/vtt; charset=utf-8']
  if (pathname.endsWith('.pdf')) return ['doc.pdf', 'application/pdf']
  if (pathname.endsWith('.jpg')) return ['poster.jpg', 'image/jpeg']
  return null
}
const openHelpFromSettings = async (page) => {
  await openSettings(page, 'Help and about')
  await page.evaluate(() => [...document.querySelectorAll('.settings .settings-row')].find((b) => b.querySelector('.settings-row-title')?.textContent.trim() === 'Help and guides').click())
  await page.waitForSelector('section.help .help-list', { timeout: 8000 })
}
const openRow = async (page, title) => {
  await page.evaluate((title) => [...document.querySelectorAll('.help-list button.help-row')].find((b) => b.querySelector('.settings-row-title')?.textContent === title).click(), title)
  await page.waitForSelector('.help-guide-page', { timeout: 6000 })
}
const heading = (page) => page.evaluate(() => document.querySelector('.help-guide-page h2')?.textContent ?? null)
const onList = (page) => page.evaluate(() => !!document.querySelector('section.help .help-list') && !document.querySelector('.help-guide-page'))
const listVisible = (page) => page.waitForFunction(() => !!document.querySelector('section.help .help-list') && !document.querySelector('.help-guide-page'), { timeout: 5000 })

export async function help() {
  console.log('\n== Help: list of guides, a page per guide, captions, PDF links, Back, entry points, layout, offline ==')
  // Who sees what: this first part runs signed out (accounts off), so `m` is the manifest as a NON-teacher sees it: only the
  // `for: 'everyone'` guides and booklets. The last part checks the other audiences. (UI-level only: the media is public.)
  const all = manifest()
  const everyone = (xs) => xs.filter((x) => x.for === 'everyone')
  const m = { ...all, guides: everyone(all.guides), booklets: everyone(all.booklets) }
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length
  const page = await newPage(ctx, { tag: 'HELP' })
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  // Accounts are off here (no /api): the welcome screen never shows, and these checks are about Help only.
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname
    if (path === '/api/config') req.respond({ status: 200, contentType: 'application/json', body: '{"accounts":false,"leaderboard":false}' })
    else if (path.startsWith('/api/')) req.respond({ status: 404, contentType: 'application/json', body: '{}' })
    else if (path.startsWith('/help/') && fixture(path)) {
      const [file, contentType] = fixture(path)
      req.respond({ status: 200, contentType, headers: { 'Accept-Ranges': 'bytes' }, body: readFileSync(resolve(FIX, file)) })
    } else req.continue()
  })
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}') } catch { /* ignore */ } })
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })

  check('the manifest has guides, each with steps and a PDF', all.guides.length >= 1 && all.guides.every((g) => g.steps.length > 0 && g.pdf.startsWith('/help/pdf/')), String(all.guides.length))
  check('every guide and booklet says who sees it (for: everyone | teachers)', [...all.guides, ...all.booklets].every((x) => x.for === 'everyone' || x.for === 'teachers'))
  const forOf = (id) => [...all.guides, ...all.booklets].find((x) => x.id === id)?.for
  check('teacher-group and the Teacher guide booklet are teachers-only; the request guide, learner guides and the Learner guide are for everyone', forOf('teacher-group') === 'teachers' && forOf('teacher-guide') === 'teachers' && forOf('request-teacher-access') === 'everyone' && forOf('learner-guide') === 'everyone' && forOf('first-lesson') === 'everyone' && forOf('sign-in') === 'everyone')
  const withVideo = m.guides.filter((g) => g.video)
  check('the manifest has guides with video entries (the media itself is published as release assets)', withVideo.length >= 1)

  // ---- entry points ---------------------------------------------------------------------------------------
  await page.waitForSelector('.home[data-ready], .home', { timeout: 8000 })
  const headerHelp = await page.evaluate(() => { const b = document.querySelector('header.top .help-link'); const r = b?.getBoundingClientRect(); return b ? { text: b.textContent.trim(), h: Math.round(r.height), w: Math.round(r.width) } : null })
  check('Study header has a visible "Help" button, at least 44px', headerHelp?.text === 'Help' && headerHelp.h >= 44 && headerHelp.w >= 44, JSON.stringify(headerHelp))
  await page.click('header.top .help-link')
  await page.waitForSelector('section.help .help-list', { timeout: 8000 })
  check('the Study "Help" button opens the Help list', await page.$eval('section.help h2', (h) => h.textContent === 'Help and guides'))
  check('the tab bar stays and Settings is the highlighted tab on the Help page', await page.evaluate(() => document.querySelector('nav.tabs button.active')?.textContent === 'Settings'))
  check('focus is on the Help heading', await page.evaluate(() => document.activeElement?.id === 'help-h'))

  // ---- English | 中文 next to the heading: the guides' language (Chinese guides fall back to English until they are published) ----
  {
    const sw = await page.$$eval('.help-lang button', (bs) => bs.map((b) => ({ text: b.textContent, pressed: b.getAttribute('aria-pressed'), h: b.getBoundingClientRect().height, lang: b.lang })))
    check('Help has an English | 中文 switch next to the heading, English pressed, 44px', sw.length === 2 && sw[0].text === 'English' && sw[0].pressed === 'true' && sw[1].text === '中文' && sw[1].lang === 'zh-Hant-TW' && sw.every((b) => b.h >= 43.5) && await page.$eval('.help-lang', (e) => e.parentElement.classList.contains('page-head') && e.getAttribute('role') === 'group'), JSON.stringify(sw))
    const errBefore = errors.length
    const zhManifest = existsSync(resolve(DIST, 'help/guides.zh-TW.json')) ? JSON.parse(readFileSync(resolve(DIST, 'help/guides.zh-TW.json'), 'utf8')) : null
    await page.click('.help-lang button[data-help-lang="zh-TW"]')
    await page.waitForFunction(() => document.querySelector('.help-lang button[data-help-lang="zh-TW"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('.help-list li'), { timeout: 8000 })
    await nap(page, 150, 300)
    const zh = await page.evaluate(() => ({ titles: [...document.querySelectorAll('.help-list .settings-row-title')].map((t) => t.textContent), note: document.querySelector('section.help p[role=status][lang]')?.textContent ?? '', lang: document.querySelector('.help-list')?.getAttribute('lang') }))
    if (zhManifest) check('中文 shows the Chinese guides (lang zh-Hant-TW)', zh.lang === 'zh-Hant-TW' && zhManifest.guides.some((g) => zh.titles.includes(g.title)), JSON.stringify(zh))
    else check('中文 before the Chinese guides are published: a calm note and the English guides', /中文教學還在準備中/.test(zh.note) && zh.lang === 'en' && zh.titles.length > 0, JSON.stringify(zh))
    await page.click('.help-lang button[data-help-lang="en"]')
    await page.waitForFunction(() => document.querySelector('.help-lang button[data-help-lang="en"]')?.getAttribute('aria-pressed') === 'true' && document.querySelector('.help-list')?.getAttribute('lang') === 'en', { timeout: 8000 })
    check('English switches back to the English guides', true)
    // Before the Chinese guides are published, asking for them is a 404 the browser logs: expected here.
    if (!zhManifest) for (let i = errors.length - 1; i >= errBefore; i--) if (/status of 404/.test(errors[i])) errors.splice(i, 1)
  }

  // ---- the list ---------------------------------------------------------------------------------------------
  const rows = await page.evaluate(() => [...document.querySelectorAll('.help-list li')].map((li) => {
    const r = li.querySelector('.help-row')
    return { tag: r.tagName, title: r.querySelector('.settings-row-title')?.textContent, sub: r.querySelector('.settings-row-sub')?.textContent, hint: r.querySelector('.help-hint')?.textContent, href: r.getAttribute('href'), download: r.hasAttribute('download'), h: Math.round(r.getBoundingClientRect().height) }
  }))
  const nb = m.booklets.length
  check('signed out: the list starts with the visible booklets (PDF rows: Learner guide only), then the everyone-guides in manifest order, no teacher rows',
    !rows.some((r) => /^Teacher/.test(r.title) || r.href?.includes('teacher-guide')) &&
    JSON.stringify(rows.map((r) => r.title)) === JSON.stringify([...m.booklets.map((b) => b.title), ...m.guides.map((g) => g.title)]) && rows.slice(0, nb).every((r, i) => r.tag === 'A' && r.href === m.booklets[i].pdf && r.download && r.hint === 'PDF'), rows.map((r) => r.title).join(' | '))
  check('every guide row says who it is for and the video length, and has a small "Video" or "PDF" hint', rows.slice(nb).every((r, i) => r.tag === 'BUTTON' && r.sub.startsWith(m.guides[i].audienceLabel) && r.hint === (m.guides[i].video ? 'Video' : 'PDF') && (!m.guides[i].video || /Video( \d|$)/.test(r.sub))), JSON.stringify(rows.slice(nb).map((r) => [r.sub, r.hint])))
  check('rows are at least 44px high', rows.every((r) => r.h >= 44))
  check('the list shows no videos or step lists (those live on the guide pages)', await page.evaluate(() => !document.querySelector('section.help video') && !document.querySelector('section.help .help-steps')))

  // ---- a guide page -----------------------------------------------------------------------------------------
  const g0 = withVideo[0]
  const i0 = m.guides.findIndex((g) => g.id === g0.id)
  await openRow(page, g0.title)
  check('tapping a row opens that guide: h2 is its title and gets focus', (await heading(page)) === g0.title && (await page.evaluate(() => document.activeElement?.tagName === 'H2')))
  check('the guide page has a "Back to Help" button', await page.evaluate(() => document.querySelector('.help-back')?.textContent.includes('Back to Help')))
  const pg = await page.evaluate(() => {
    const v = document.querySelector('video')
    const a = document.querySelector('a.help-pdf')
    return {
      video: v ? { controls: v.controls, autoplay: v.autoplay, preload: v.getAttribute('preload'), poster: v.getAttribute('poster'), src: v.querySelector('source')?.getAttribute('src'), tracks: [...v.querySelectorAll('track')].map((t) => ({ kind: t.kind, src: t.getAttribute('src'), def: t.default })) } : null,
      pdf: a?.getAttribute('href'), pdfText: a?.textContent, pdfDownload: a?.hasAttribute('download'),
      steps: [...document.querySelectorAll('.help-steps li .help-step-text')].map((s) => s.textContent),
      next: document.querySelector('.help-next')?.textContent ?? null,
    }
  })
  check('the video has native controls, no autoplay, preload none, the poster and the mp4', !!pg.video && pg.video.controls && !pg.video.autoplay && pg.video.preload === 'none' && pg.video.poster === g0.video.poster && pg.video.src === g0.video.src, JSON.stringify(pg.video))
  check('the video has one default English captions track', pg.video?.tracks.length === 1 && pg.video.tracks[0].kind === 'captions' && pg.video.tracks[0].def && pg.video.tracks[0].src === g0.video.captions)
  check('"Download PDF" points at the guide PDF', pg.pdfText === 'Download PDF' && pg.pdf === g0.pdf && pg.pdfDownload)
  check('every written step is there, numbered, in order', JSON.stringify(pg.steps) === JSON.stringify(g0.steps.map((s) => s.text)))
  check('"Next guide" names the following guide (none on the last)', i0 === m.guides.length - 1 ? pg.next === null : pg.next === `Next guide: ${m.guides[i0 + 1].title} ›`, String(pg.next))
  const cues = await page.evaluate(async (u) => (await fetch(u)).text(), g0.video.captions)
  check('the captions file is WebVTT', cues.startsWith('WEBVTT'))

  // Back behaviour: the button, then the browser/hardware Back, with a single history entry per page.
  await page.evaluate(() => document.querySelector('.help-back').click())
  await listVisible(page)
  check('"Back to Help" returns to the list and focus lands on the row we came from', await page.evaluate((t) => document.activeElement?.querySelector?.('.settings-row-title')?.textContent === t, g0.title))
  await openRow(page, g0.title)
  await page.goBack()
  await listVisible(page)
  check('the browser Back from a guide returns to the list (and stays in the app)', (await onList(page)) && page.url().startsWith(env.base))
  if (m.guides.length > 1) {
    await openRow(page, m.guides[0].title)
    const nextBtn = await page.$('.help-next')
    await nextBtn.click()
    await page.waitForFunction((t) => document.querySelector('.help-guide-page h2')?.textContent === t, { timeout: 5000 }, m.guides[1].title)
    check('"Next guide" opens the next guide with focus on its heading', await page.evaluate(() => document.activeElement?.tagName === 'H2'))
    await page.goBack()
    await listVisible(page)
    check('after Next guide, one Back still returns to the list', await onList(page))
  }
  await page.evaluate(() => document.querySelector('.help-back').click())
  await page.waitForSelector('.home', { timeout: 5000 })
  check('Back from the list returns to Study', await page.evaluate(() => !document.querySelector('section.help') && !!document.querySelector('.home')))

  // From Settings: guide > browser Back > list > browser Back > the Settings page it was opened from.
  await openHelpFromSettings(page)
  check('Settings > "Help and guides" opens the Help list', true)
  await openRow(page, g0.title)
  await page.goBack()
  await listVisible(page)
  check('Settings > Help > guide: the browser Back returns to the Help list first', await onList(page))
  await page.goBack()
  await page.waitForSelector('.settings-home', { timeout: 5000 })
  check('...and the next Back returns to the Settings list, like the Back from any Settings page (never out of the app)', page.url().startsWith(env.base))
  await openHelpFromSettings(page)
  await page.evaluate(() => document.querySelector('.help-back').click())
  await page.waitForSelector('.settings-page-help', { timeout: 4000 })
  check('Back from the Help list returns to Help and about', true)

  // ---- every media link the page points at is served (here: the fixtures) ----------------------------------------
  const urls = [...new Set([...m.guides.flatMap((g) => [g.pdf, g.video?.src, g.video?.captions, g.video?.poster]), ...m.booklets.map((b) => b.pdf)].filter(Boolean))]
  const statuses = await page.evaluate(async (urls) => Promise.all(urls.map(async (u) => { const r = await fetch(u, { method: 'HEAD' }); return [u, r.status, r.headers.get('content-type')] })), urls)
  check('every PDF, video, captions file and poster link answers 200 with the right type (fixtures)', statuses.every(([u, s, t]) => s === 200 && (u.endsWith('.pdf') ? /pdf/.test(t) : u.endsWith('.mp4') ? /video\/mp4/.test(t) : u.endsWith('.vtt') ? /text\/vtt/.test(t) : /image/.test(t))), JSON.stringify(statuses.filter(([, s]) => s !== 200)))

  // ---- who sees what: non-teacher, teacher (admin), owner (super), signed out; a hidden guide degrades to the list ---------------
  {
    const TG = 'Teacher: create a group and manage it', RG = 'How to ask for teacher access'
    const ctx2 = await env.browser.createBrowserContext()
    const openAs = async (opts, pre) => {
      const pg = await newPage(ctx2, { tag: 'HELP' })
      await pg.setBypassServiceWorker(true)
      await pg.setRequestInterception(true)
      await pg.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}') } catch { /* ignore */ } })
      if (pre) await pg.evaluateOnNewDocument(pre)
      const f = installFake(pg, { leaderboard: false, ...opts })
      await pg.goto(env.base + '/', { waitUntil: 'networkidle0' })
      await pg.waitForSelector('header.top .help-link', { timeout: 8000 })
      for (let i = 0; i < 40 && !f.calls.some((c) => c.path === '/api/account/me'); i++) await wait(100)
      await wait(300)
      await pg.click('header.top .help-link')
      await pg.waitForSelector('section.help .help-list', { timeout: 8000 })
      return { pg, f }
    }
    const titles = (pg) => pg.evaluate(() => [...document.querySelectorAll('.help-list li .settings-row-title')].map((e) => e.textContent))
    const want = (g, b) => [...b.map((x) => x.title), ...g.map((x) => x.title)]
    for (const [label, opts] of [['signed-in learner (role user)', { role: 'user' }], ['signed out', { signedIn: false, role: 'user' }]]) {
      const { pg } = await openAs(opts)
      const t = await titles(pg)
      check(label + ': sees only the everyone-guides and booklets, including the request guide', JSON.stringify(t) === JSON.stringify(want(everyone(all.guides), everyone(all.booklets))) && t.includes(RG) && !t.includes(TG) && !t.includes('Teacher guide'), t.join(' | '))
      check(label + ': no link to a teacher PDF anywhere on the list', !(await pg.$('section.help a[href*="teacher-guide"]')))
      await pg.click('.help-list button.help-row[data-help-row="request-teacher-access"]')
      await pg.waitForSelector('.help-guide-page', { timeout: 6000 })
      check(label + ': the request guide opens, and its Next guide (none after the last) never leads to a teacher guide', (await heading(pg)) === RG && !(await pg.$eval('.help-guide-page', (e) => /Teacher: /.test(e.querySelector('.help-next')?.textContent ?? ''))))
      await pg.close()
    }
    for (const role of ['admin', 'super']) {
      const { pg } = await openAs({ role })
      const t = await titles(pg)
      check(role + ' (teacher): sees every guide and booklet, including the Teacher guide and the teacher group guide', JSON.stringify(t) === JSON.stringify(want(all.guides, all.booklets)) && t.includes(TG) && t.includes('Teacher guide') && t.includes(RG), t.join(' | '))
      await pg.close()
    }
    {
      // A guide link the person cannot open (hidden from them, or missing from the manifest: here an older published guides.json
      // without the request guide) falls back to the list instead of an empty page, and Back still works.
      const { pg } = await openAs({ role: 'user', signedIn: false, leaderboard: false }, () => {
        const real = window.fetch.bind(window)
        window.fetch = async (u, ...rest) => {
          const r = await real(u, ...rest)
          if (!String(u).includes('/help/guides.json')) return r
          const j = await r.json()
          j.guides = j.guides.filter((g) => g.id !== 'request-teacher-access')
          return new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } })
        }
      })
      await pg.evaluate(() => [...document.querySelectorAll('section.help button')].find((b) => b.textContent === 'Teaching a class? How to create a group').click())
      await pg.waitForSelector('section.teachers', { timeout: 6000 })
      await pg.evaluate(() => [...document.querySelectorAll('section.teachers button')].find((b) => b.textContent === 'Video guide: how to ask for teacher access').click())
      await pg.waitForSelector('section.help .help-list', { timeout: 6000 })
      await wait(300)
      check('a guide link to a guide that is not available degrades to the Help list (no empty page, no guide page)', (await onList(pg)) && !(await pg.$('.help-guide-page')))
      await pg.close()
    }
    await ctx2.close()
    // The signed-out sessions above legitimately get 401 from /api/account/me.
    for (let i = errors.length - 1; i >= errors0; i--) if (/status of 401/.test(errors[i])) errors.splice(i, 1)
  }

  // ---- layout: the list and a guide page -------------------------------------------------------------------------
  await openHelpFromSettings(page)
  for (const [w, scheme] of [[320, 'light'], [390, 'light'], [320, 'dark'], [390, 'dark']]) {
    await page.setViewport({ width: w, height: 800, isMobile: true })
    await setScheme(page, scheme)
    for (const where of ['list', 'guide']) {
      if (where === 'guide') await openRow(page, m.guides[i0].title)
      else if (!(await onList(page))) { await page.evaluate(() => document.querySelector('.help-back').click()); await listVisible(page) }
      await wait(150)
      const lay = await page.evaluate(() => {
        const d = document.documentElement
        const small = [...document.querySelectorAll('section.help a, section.help button, section.help summary')].filter((e) => e.getBoundingClientRect().height < 43.5 && e.getBoundingClientRect().height > 0).map((e) => e.textContent.trim().slice(0, 30))
        const wide = [...document.querySelectorAll('section.help *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 3).map((e) => e.className || e.tagName)
        const st = document.querySelector('.help-step-text')
        return { sw: d.scrollWidth, iw: innerWidth, small, wide, fs: st ? parseFloat(getComputedStyle(st).fontSize) : 99 }
      })
      check(`${w}px ${scheme} ${where}: no horizontal overflow, targets >= 44px, step text >= 17px`, lay.sw <= lay.iw && lay.small.length === 0 && lay.wide.length === 0 && lay.fs >= 17, JSON.stringify(lay))
      if (w === 390) await page.screenshot({ path: resolve(ARTIFACTS, `help-${where}-${scheme}-390.png`), fullPage: false })
    }
  }
  await page.setViewport({ width: 390, height: 844, isMobile: true })
  await setScheme(page, 'light')

  check('no console or page errors before the offline checks', errors.length === errors0, errors.slice(errors0).join(' | ').slice(0, 300))

  // ---- offline: text stays, videos give way ---------------------------------------------------------------
  await page.evaluate(() => document.querySelector('.help-back').click()) // guide -> list
  await listVisible(page)
  await page.evaluate(() => document.querySelector('.help-back').click()) // list -> Help and about
  await page.waitForSelector('.settings-page-help')
  await page.setOfflineMode(true)
  await page.evaluate(() => window.dispatchEvent(new Event('offline')))
  await openHelpFromSettings(page)
  await openRow(page, g0.title)
  const off = await page.evaluate(() => ({ videos: document.querySelectorAll('video').length, steps: document.querySelectorAll('.help-steps li').length, note: !!document.querySelector('.help-offline') }))
  check('offline: the remembered steps still show on the guide page, the video is replaced by a note', off.videos === 0 && off.steps === g0.steps.length && off.note, JSON.stringify(off))
  // The failed network fetch of guides.json is the point of this step, not an app error.
  for (let i = errors.length - 1; i >= errors0; i--) if (/ERR_INTERNET_DISCONNECTED|Failed to (load resource|fetch)|net::/.test(errors[i])) errors.splice(i, 1)
  await page.setOfflineMode(false)
  await page.evaluate(() => window.dispatchEvent(new Event('online')))

  await ctx.close()
}
