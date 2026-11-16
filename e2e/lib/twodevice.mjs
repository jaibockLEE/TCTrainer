// "realworker" suite (opt-in: node smoke.mjs --only=realworker): the REAL Worker (worker/index.ts) on `wrangler dev --local` with a real local D1,
// driven by separate puppeteer browser contexts ("devices": own IndexedDB, localStorage and cookies). Nothing is faked: sign-in codes come from
// the X-Dev-Code header the Worker adds when ENVIRONMENT=dev, sync/board/admin requests hit the real routes, and the server state is checked by
// calling the Worker API from this script with each device's own session cookie.
//   A signs in (new account), seeds progress, ticks lessons, syncs        -> server holds it
//   B (fresh device) signs in with the same email and receives A's data   -> Dexie + Home show it
//   B changes things (tick/untick, a real guided run); A pulls            -> both devices converge
//   admin creates a group + invite link; a friend joins from the link; admin sets this week's lessons; Friends shows rank, XP and Focus ranking
//   a learner asks for teacher access in the app, the owner approves it in Settings > Account > Admins, the learner becomes an admin and creates a group
//   B revokes A's session (A's 401 handling), A signs in again, signs out; rate limits are not hammered
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, openLessonPage, guidedUp, playRun, leaveSummary, readStore, openSettings, wait } from './harness.mjs'
import { startRealWorker } from './realworker.mjs'

const TAG = 'RW'
const stamp = Date.now().toString(36)
const ADMIN = `owner-${stamp}@example.com` // the SUPER_ADMIN_EMAIL of this Worker
const USER = `learner-${stamp}@example.com`
const FRIEND = `friend-${stamp}@example.com`
const TEACHER = `teacher-${stamp}@example.com`
const utcToday = () => new Date().toISOString().slice(0, 10)
const FOCUS_LESSON = '2-3'

// ---- generic helpers -------------------------------------------------------------------------------------------------------

/** Polls until fn() is truthy (or throws on timeout with `what`). */
async function until(what, fn, { timeout = 15_000, interval = 100 } = {}) {
  const t0 = Date.now()
  let last
  for (;;) {
    try { last = await fn(); if (last) return last } catch (e) { last = e }
    if (Date.now() - t0 > timeout) throw new Error(`timed out waiting for ${what}${last instanceof Error ? ': ' + last.message : ''}`)
    await wait(interval)
  }
}
const waitFn = (page, fn, arg, timeout = 15_000) => page.waitForFunction(fn, { timeout }, arg)

/** A Worker API call as a device: its session cookie, the CSRF header, JSON. */
async function api(base, cookie, method, path, body, { csrf = true } = {}) {
  const headers = { 'Content-Type': 'application/json' }
  if (cookie) headers.Cookie = `tcs=${cookie}`
  if (csrf) headers['X-TCT'] = '1'
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
  const text = await res.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not JSON */ }
  return { status: res.status, json, headers: res.headers }
}

/** One device: a fresh browser context and page against the Worker, recording the API traffic. */
async function openDevice(base, name, { landing = 'skipped', url = '/' } = {}) {
  const ctx = await env.browser.createBrowserContext()
  const page = await newPage(ctx, { tag: `${TAG}-${name}` })
  await page.setBypassServiceWorker(true)
  if (landing) await page.evaluateOnNewDocument((v) => { try { if (!sessionStorage.getItem('__seeded')) { localStorage.setItem('tctrainer.landing', v); sessionStorage.setItem('__seeded', '1') } } catch { /* ignore */ } }, landing)
  const dev = { name, ctx, page, base, net: [], devCode: null }
  page.on('response', (res) => {
    const u = new URL(res.url())
    if (!u.pathname.startsWith('/api/')) return
    dev.net.push({ status: res.status(), method: res.request().method(), path: u.pathname, at: Date.now() })
    if (u.pathname === '/api/auth/start' || u.pathname === '/api/account/delete/start') dev.devCode = res.headers()['x-dev-code'] ?? null
  })
  await page.goto(base + url, { waitUntil: 'load' })
  return dev
}
const calls = (dev, prefix, extra = () => true) => dev.net.filter((n) => n.path.startsWith(prefix) && extra(n))
const cookieOf = async (dev) => (await dev.ctx.cookies()).find((c) => c.name === 'tcs' && c.value)?.value ?? null

/** Opens a tab; waits for it to exist (Friends only appears once the app knows the features and the sign-in). */
const tab = async (page, label) => {
  await page.waitForFunction((label) => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === label), { timeout: 15_000 }, label)
  await page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label).click() }, label)
}
const press = async (page, label, sel = 'button') => {
  const ok = await page.evaluate((label, sel) => {
    const b = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === label || e.getAttribute('aria-label') === label)
    if (!b || b.disabled) return false
    b.scrollIntoView({ block: 'center' }); b.click(); return true
  }, label, sel)
  if (!ok) throw new Error(`no enabled "${label}" button in ${sel}`)
}
const pressWhenReady = async (page, label, sel) => { await until(`button "${label}"`, () => press(page, label, sel).then(() => true, () => false)) }
/** Opens a row of the Friends admin pages ('admin-tools', 'super-tools', 'members', 'lessons', 'invite', 'people', 'feedback', 'admins'). */
const pressRow = (page, row) => page.evaluate((row) => { const b = document.querySelector(`[data-admin-row="${row}"]`); if (!b) throw new Error('no row ' + row); b.scrollIntoView({ block: 'center' }); b.click() }, row)
const textOf = (page, sel) => page.$eval(sel, (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => '')
const typeInto = async (page, sel, v) => { await page.focus(sel); await page.$eval(sel, (i) => i.select()); await page.keyboard.press('Backspace'); await page.type(sel, v) }
const appDbReady = (page) => page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 15_000 })
const settingsOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('tctrainer.settings') || '{}'))
const ticked = async (page) => (await settingsOf(page)).activeLessons ?? []

/** Settings > Account sign-in or the landing form (same component): email, 13+ tick, the dev code from the Worker's X-Dev-Code header. */
async function signIn(dev, email, { root = '.account' } = {}) {
  const { page } = dev
  dev.devCode = null
  // The sign-in form only renders once the app has fetched /api/config; on a loaded machine that can take a while.
  await page.waitForSelector(`${root} input[type=email]`, { timeout: 20_000 })
  await typeInto(page, `${root} input[type=email]`, email)
  await page.click(`${root} .acct-check input`)
  await page.evaluate((root) => { const f = document.querySelector(`${root} form`); f.querySelector('button[type=submit]').click() }, root)
  await page.waitForSelector(`${root} input.acct-code`, { timeout: 15_000 })
  const code = await until('the X-Dev-Code header on /api/auth/start', () => dev.devCode)
  if (!/^\d{6}$/.test(code)) throw new Error(`bad dev code ${code}`)
  await page.type(`${root} input.acct-code`, code)
}
const accountUp = async (dev) => {
  await openSettings(dev.page, 'Account')
  await dev.page.waitForSelector('section.account', { timeout: 10_000 })
}
const chip = (page) => page.$eval('.acct-chip', (e) => ({ state: e.dataset.state, text: e.innerText.replace(/\s+/g, ' ').trim() })).catch(() => null)
const chipIdle = (page, timeout = 30_000) => waitFn(page, () => document.querySelector('.acct-chip')?.dataset.state === 'idle', undefined, timeout)

/** "Sync now" on the Settings screen, then waits for a finished pass (a pull answered, chip idle again). */
async function syncNow(dev) {
  const { page } = dev
  await accountUp(dev)
  await chipIdle(page)
  const n0 = calls(dev, '/api/sync/pull').length
  await pressWhenReady(page, 'Sync now', '.acct-syncrow button')
  await until('a sync pass', async () => calls(dev, '/api/sync/pull').length > n0 && (await chip(page))?.state === 'idle', { timeout: 30_000 })
}

/**
 * Reloads and opens Friends with the HTTP cache ON and the saved board left in localStorage: the app must fetch a fresh board on its own
 * (the Worker says no-cache, the client says no-store, opening the tab refetches), then the row is read once that fetch has landed.
 */
async function reopenFriends(dev) {
  const page = dev.page
  const n0 = calls(dev, '/api/board', (n) => n.method === 'GET' && n.path === '/api/board').length
  await page.reload({ waitUntil: 'load' })
  await tab(page, 'Friends')
  await until('a fresh board fetch after opening Friends', async () => calls(dev, '/api/board', (n) => n.method === 'GET' && n.path === '/api/board').length > n0, { timeout: 20_000 })
  await page.waitForSelector('table.lb-table tr.lb-me', { timeout: 20_000 })
  await waitFn(page, () => { const b = [...document.querySelectorAll('.lb-foot button')].find((x) => /Refresh|Updating/.test(x.textContent ?? '')); return !!b && !b.disabled }, undefined, 15_000)
}
const meRow = (page) => page.$eval('table.lb-table tr.lb-me', (r) => r.innerText.replace(/\s+/g, ' '))

/** Ticks or unticks "Study Book B lesson L" on the Study tab. */
async function tickOnHome(page, book, lesson) {
  await tab(page, 'Study')
  await page.waitForSelector('details.book', { timeout: 10_000 })
  await page.evaluate((book, lesson) => {
    const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === `Book ${book}`)
    d.open = true
    d.querySelector(`input[aria-label="Study Book ${book} lesson ${lesson}"]`).click()
  }, book, lesson)
}
const tickedOnHome = async (page, book, lesson) => {
  await tab(page, 'Study')
  await page.waitForSelector('details.book', { timeout: 10_000 })
  return page.evaluate((book, lesson) => {
    const d = [...document.querySelectorAll('details.book')].find((x) => x.querySelector('.book-name')?.textContent.trim() === `Book ${book}`)
    d.open = true
    return d.querySelector(`input[aria-label="Study Book ${book} lesson ${lesson}"]`)?.checked ?? null
  }, book, lesson)
}

/** Study rows written straight into IndexedDB (before the first sign-in, whose first merge marks everything dirty and uploads it). */
async function seed(page, { cards = [], days = [], lessons = [] }) {
  await appDbReady(page)
  await page.evaluate((cards, days, lessons) => new Promise((res, rej) => {
    const r = indexedDB.open('tctrainer')
    r.onerror = () => rej(r.error)
    r.onsuccess = () => {
      const d = r.result
      const tx = d.transaction(['cards', 'reviews', 'days', 'lessons'], 'readwrite')
      const t0 = Date.now()
      cards.forEach((c, i) => {
        tx.objectStore('cards').put({ id: c.id, wordId: c.wordId, skill: c.skill, introduced: '2026-09-10', due: new Date(t0 + 86400000), stability: 3, difficulty: 5, elapsed_days: 0, scheduled_days: 3, learning_steps: 0, reps: 2, lapses: 0, state: 2, last_review: new Date(t0 - 3600000 * (i + 2)) })
        tx.objectStore('reviews').add({ cardId: c.id, rating: 3, stateBefore: 2, reviewedAt: new Date(t0 - 3600000 * (i + 2)), durationMs: 1800 })
      })
      for (const day of days) tx.objectStore('days').put(day)
      for (const l of lessons) tx.objectStore('lessons').put({ ...l, completedAt: new Date(t0 - 86400000) })
      tx.oncomplete = () => { d.close(); res() }
      tx.onerror = () => rej(tx.error)
    }
  }), cards, days, lessons)
}

const A_CARDS = [{ id: 'b1-1-1:recall', wordId: 'b1-1-1', skill: 'recall' }, { id: 'b1-1-2:recognition', wordId: 'b1-1-2', skill: 'recognition' }]
const A_DAYS = [{ date: '2026-09-14', answers: { flashcards: 12 }, finished: [], xp: 80, xpBy: { review: 80 } }, { date: '2026-09-15', answers: { flashcards: 3 }, finished: [] }]
const A_LESSONS = [{ lessonId: '1-2', runs: 1, bestAccuracy: 0.9, lastAccuracy: 0.9, xpTotal: 150, missed: {} }]

/** The lesson ticks the account holds, read straight from the pulled lessons page: { '2-3': {on, at}, ... }. */
async function serverSel(base, cookie) {
  let since = 0
  for (let i = 0; i < 20; i++) {
    const r = await api(base, cookie, 'GET', `/api/sync/pull?since=${since}`)
    const page = (r.json?.pages ?? []).find((p) => p.kind === 'lessons')
    if (page) return page.data?.prefs?.sel ?? {}
    if (!r.json?.more) break
    since = r.json.seq
  }
  return {}
}
const onSet = (sel) => Object.entries(sel).filter(([, v]) => v.on).map(([k]) => k).sort()

const ids = (rows, key) => (rows ?? []).map((r) => r[key]).sort()

// ---- the suite -------------------------------------------------------------------------------------------------------------

export async function realworker() {
  console.log('\n== Real Worker + local D1: two devices, groups, focus, sign-out and revoke ==')
  const errors0 = errors.length
  const t0 = Date.now()
  const worker = await startRealWorker({ superAdminEmail: ADMIN })
  const base = worker.url
  const devices = []
  const dev = async (...a) => { const d = await openDevice(base, ...a); devices.push(d); return d }
  console.log(`  Worker up at ${base} in ${((Date.now() - t0) / 1000).toFixed(0)}s`)
  try {
    const cfg = await api(base, null, 'GET', '/api/config')
    check('real Worker: /api/config reports accounts and the leaderboard on', cfg.status === 200 && cfg.json?.accounts === true && cfg.json?.leaderboard === true, JSON.stringify(cfg.json))

    // ---- (a) device A: new account, seeded progress, ticks -----------------------------------------------------------------
    const A = await dev('A')
    await tab(A.page, 'Study')
    await seed(A.page, { cards: A_CARDS, days: A_DAYS, lessons: A_LESSONS })
    await tickOnHome(A.page, 2, 3) // before the first sign-in: part of the first merge
    await accountUp(A)
    await signIn(A, USER)
    await waitFn(A.page, () => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''))
    await chipIdle(A.page)
    const aCookie = await cookieOf(A)
    check('A: signed in on the real Worker (HttpOnly session cookie set, scoped to /api)', !!aCookie && (await A.ctx.cookies()).some((c) => c.name === 'tcs' && c.httpOnly && c.path === '/api'))
    await tickOnHome(A.page, 3, 1) // after: a live change
    await syncNow(A)
    const meA = await api(base, aCookie, 'GET', '/api/account/me')
    check('server: GET /api/account/me for A shows the account, role user and one device', meA.status === 200 && meA.json?.role === 'user' && meA.json?.devices?.length === 1 && meA.json.devices[0].current, JSON.stringify(meA.json))
    const exportA = await api(base, aCookie, 'GET', '/api/account/export')
    const bk = exportA.json
    const serverCards = Object.keys(bk?.cards ?? bk?.data?.cards ?? {})
    check('server: A\'s export holds the seeded cards, days, lesson and both ticks', exportA.status === 200 && JSON.stringify(bk).includes('b1-1-1:recall') && JSON.stringify(bk).includes('b1-1-2:recognition') && JSON.stringify(bk).includes('2026-09-14') && JSON.stringify(bk).includes('"1-2"'), `status ${exportA.status}, keys ${Object.keys(bk ?? {})}, cards ${serverCards}`)
    const selA = await serverSel(base, aCookie)
    check('server: the lesson ticks 2-3 and 3-1 are on the account (stamped, on)', onSet(selA).includes('2-3') && onSet(selA).includes('3-1'), JSON.stringify(selA))

    // ---- (b) device B: fresh context, same email, first merge ---------------------------------------------------------------
    const B = await dev('B')
    await accountUp(B)
    check('B starts as a blank device (none of the cards, days or ticks of A)', !ids(await readStore(B.page, 'cards'), 'id').includes(A_CARDS[0].id) && ((await readStore(B.page, 'days')) ?? []).every((d) => d.date !== '2026-09-14') && !(await ticked(B.page)).includes('2-3'))
    await signIn(B, USER)
    await waitFn(B.page, () => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''))
    await chipIdle(B.page)
    await until('B to receive A\'s ticks', async () => { const t = await ticked(B.page); return t.includes('2-3') && t.includes('3-1') })
    const bCookie = await cookieOf(B)
    check('B: a different session/device from A, both listed by the server', !!bCookie && bCookie !== aCookie && (await api(base, bCookie, 'GET', '/api/account/me')).json?.devices?.length === 2)
    await until('B to hold A\'s cards', async () => { const have = ids(await readStore(B.page, 'cards'), 'id'); return A_CARDS.every((c) => have.includes(c.id)) })
    check('B (Dexie): A\'s cards, days and lesson progress arrived', ids(await readStore(B.page, 'days'), 'date').filter((d) => d === '2026-09-14' || d === '2026-09-15').length === 2 && ids(await readStore(B.page, 'lessons'), 'lessonId').includes('1-2'), JSON.stringify(await readStore(B.page, 'days')))
    check('B (Dexie): the review history arrived', ((await readStore(B.page, 'reviews')) ?? []).length >= 2)
    check('B: the merge note is shown and the chip says Synced', /Synced/.test((await chip(B.page))?.text ?? ''), JSON.stringify(await chip(B.page)) + ' | ' + (await textOf(B.page, 'section.account')).slice(0, 300))
    check('B (Home): lessons 2-3 and 3-1 are ticked', (await tickedOnHome(B.page, 2, 3)) === true && (await tickedOnHome(B.page, 3, 1)) === true)

    // ---- (c) B changes things; A pulls; both converge ------------------------------------------------------------------------
    await tickOnHome(B.page, 4, 1) // new tick
    await tickOnHome(B.page, 2, 3) // untick, later than A's tick: last writer wins
    const T = env.target
    await openLessonPage(B.page, T.book, T.lesson, base) // a real guided run: lessons row, XP, cards, reviews, mastery written by the app itself
    await B.page.click('.guided-card .primary')
    await guidedUp(B.page)
    let sp = 0
    await playRun(B.page, { prefix: 'rw', overflow: false, netWords: [], decide: (step) => (step.type === 'speak-line' ? ['selfreport-yes', 'skip'][sp++ % 2] : 'correct') })
    await leaveSummary(B.page)
    await syncNow(B)
    const lessonKey = `${T.book}-${T.lesson}`
    await syncNow(A)
    await until('A to get B\'s lesson ticks', async () => { const t = await ticked(A.page); return t.includes('4-1') && !t.includes('2-3') })
    const aT = await ticked(A.page), bT = await ticked(B.page)
    check('both devices converged on the lesson ticks (B\'s later untick of 2-3 won, 3-1 and 4-1 kept)', JSON.stringify(aT) === JSON.stringify(bT) && aT.includes('3-1') && aT.includes('4-1') && !aT.includes('2-3'), JSON.stringify({ aT, bT }))
    await until('A to get B\'s guided run', async () => ids(await readStore(A.page, 'lessons'), 'lessonId').includes(lessonKey))
    const dayXp = async (p) => ((await readStore(p, 'days')) ?? []).reduce((n, d) => n + (d.xp ?? 0), 0)
    const aXp = await dayXp(A.page), bXp = await dayXp(B.page)
    check('A has B\'s guided-lesson progress and the same total XP', aXp === bXp && aXp > 80, `A ${aXp}, B ${bXp}`)
    check('A (Home): B\'s ticks show, the untick too', (await tickedOnHome(A.page, 4, 1)) === true && (await tickedOnHome(A.page, 2, 3)) === false)
    await syncNow(B) // B picks up whatever A pushed meanwhile
    const cardsA = ids(await readStore(A.page, 'cards'), 'id'), cardsB = ids(await readStore(B.page, 'cards'), 'id')
    check('both devices hold the same cards (incl. the ones learned in the run)', cardsA.length > A_CARDS.length && cardsA.join() === cardsB.join(), `${cardsA.length} vs ${cardsB.length}`)
    const selNow = await serverSel(base, bCookie)
    check('server: the ticks on the account are the latest ones (2-3 off with a later stamp than the first tick, 3-1 and 4-1 on)', selNow['2-3']?.on === false && selNow['2-3'].at > selA['2-3'].at && onSet(selNow).includes('3-1') && onSet(selNow).includes('4-1'), JSON.stringify(selNow))
    const exp2 = JSON.stringify((await api(base, aCookie, 'GET', '/api/account/export')).json)
    check('server: the export now also holds B\'s lesson record', exp2.includes(`"${lessonKey}"`), exp2.length + ' bytes')

    // ---- (d) groups: the super admin creates one, a friend joins from the invite link, focus -----------------------------------------
    const OWNER = await dev('owner')
    await accountUp(OWNER)
    await signIn(OWNER, ADMIN)
    await waitFn(OWNER.page, () => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''))
    await chipIdle(OWNER.page)
    const ownerCookie = await cookieOf(OWNER)
    const meO = await api(base, ownerCookie, 'GET', '/api/account/me')
    check('server: SUPER_ADMIN_EMAIL signs in as role "super"', meO.json?.role === 'super', JSON.stringify(meO.json))
    await tab(OWNER.page, 'Friends')
    await OWNER.page.waitForSelector('section.lb form.lb-form', { timeout: 15_000 })
    const hasCreate = await OWNER.page.evaluate(() => [...document.querySelectorAll('form.lb-form')].some((f) => f.querySelector('h2')?.textContent === 'Create a group'))
    check('Friends (super admin, no group yet): the learner tab with Join with a code and the Create a group form, plus an Admin tools row; no Your groups block', hasCreate && /Find your group/.test(await OWNER.page.$eval('#lb-step-h', (e) => e.textContent)) && !/Your groups/.test(await textOf(OWNER.page, 'section.lb')))
    await OWNER.page.evaluate(() => { const f = [...document.querySelectorAll('form.lb-form')].find((x) => x.querySelector('h2')?.textContent === 'Create a group'); f.querySelector('input').focus() })
    await OWNER.page.keyboard.type('Real Class')
    await pressWhenReady(OWNER.page, 'Create group', 'form.lb-form button')
    await OWNER.page.waitForSelector('.lb-code-panel .lb-link', { timeout: 15_000 })
    const link = await OWNER.page.$eval('.lb-code-panel .lb-link', (i) => i.value)
    const m = /#join=([A-Z0-9]{8})$/.exec(link)
    check('the invite link was shown after creating the group (…/#join=CODE)', !!m && link.startsWith(base), link)
    const CODE = m?.[1]
    await press(OWNER.page, 'Done', '.lb-code-panel button')
    const groups = await api(base, ownerCookie, 'GET', '/api/admin/groups')
    const gid = groups.json?.groups?.[0]?.id
    check('server: /api/admin/groups lists the new group, owned by the admin', groups.status === 200 && groups.json?.groups?.length === 1 && groups.json.groups[0].name === 'Real Class' && groups.json.groups[0].mine === true, JSON.stringify(groups.json))
    const inv = await api(base, ownerCookie, 'GET', `/api/board/groups/${gid}/invite`)
    check('server: the invite endpoint reveals the same code the link carries', inv.json?.available === true && inv.json?.code === CODE, JSON.stringify(inv.json))

    // the friend: a brand-new device, opens the link signed out (landing + banner), has XP in the focus lesson in its own Dexie
    const F = await dev('friend', { landing: null, url: `/#join=${CODE}` })
    await F.page.waitForSelector('main.landing', { timeout: 15_000 })
    check('friend: link opened signed out shows the invite banner, no group name, and removes the code from the address bar', /You've been invited to join a group/.test(await textOf(F.page, 'main.landing')) && !/Real Class/.test(await textOf(F.page, 'main.landing')) && !F.page.url().includes('join='), F.page.url())
    const day = utcToday()
    await F.page.evaluate(() => window.dispatchEvent(new Event('focus')))
    // The landing screen may not have opened the database yet: touching Study ("Continue without an account") would drop the invite flow, so seed once Dexie exists.
    const dbThere = await F.page.waitForFunction(async () => ((await indexedDB.databases()).find((d) => d.name === 'tctrainer')?.version ?? 0) >= 70, { timeout: 8000 }).then(() => true, () => false)
    check('friend: the app database exists on the landing screen (so progress can be seeded before sign-in)', dbThere)
    if (dbThere) await seed(F.page, { days: [{ date: day, answers: { flashcards: 4 }, finished: [], xp: 60, xpBy: { lesson: 60 }, xpByLesson: { [FOCUS_LESSON]: 40, '1-1': 20 }, lessonRuns: 1 }] })
    await signIn(F, FRIEND, { root: 'main.landing' })
    await F.page.waitForSelector('.lb-invite', { timeout: 20_000 })
    check('friend: after sign-in the Friends tab offers "Join this group" with the code prefilled', /Join this group/.test(await textOf(F.page, '.lb-invite')) && /ABCD|[A-Z0-9]{4} [A-Z0-9]{4}/.test(await textOf(F.page, '.lb-invite')))
    const fCookie = await cookieOf(F)
    await press(F.page, 'Join this group', '.lb-invite button')
    await waitFn(F.page, () => /You joined Real Class/.test(document.querySelector('.lb-notice')?.innerText ?? ''), undefined, 15_000)
    const myBoard = await api(base, fCookie, 'GET', '/api/board/me')
    check('server: GET /api/board/me for the friend lists the group with role member', myBoard.status === 200 && myBoard.json?.groups?.some((g) => g.id === gid && g.role === 'member'), JSON.stringify(myBoard.json))
    // the friend's days page reaches the Worker with the first sync; the weekly score is recomputed from it, never taken from the client
    await until('the friend\'s 60 XP on the real board', async () => {
      const b = await api(base, fCookie, 'GET', `/api/board?group=${gid}`)
      return b.json?.me?.xp === 60 && b.json.me.rank === 1
    }, { timeout: 30_000 })
    const boardRes = await api(base, fCookie, 'GET', `/api/board?group=${gid}`)
    const board = boardRes.json
    check('server: board answers are never cacheable without revalidation (Cache-Control private, no-cache)', /^private, no-(cache|store)$/.test(boardRes.headers.get('cache-control') ?? ''), boardRes.headers.get('cache-control') ?? '')
    check('server: weekly board has the friend (60 XP, rank 1, 1 active day) and the admin below with 0', board.me.rank === 1 && board.me.activeDays === 1 && board.rows.length === 2 && board.rows[1].xp === 0 && board.rows[0].isMe === true, JSON.stringify(board))
    check('server: the board never carries email addresses', !JSON.stringify(board).includes('@'), JSON.stringify(board))
    await reopenFriends(F)
    const row = await meRow(F.page)
    check('friend (Friends tab): own row (You) shows rank 1 and 60 XP', /^1\b/.test(row) && /\(You\)/.test(row) && /\b60\b/.test(row), row)
    check('friend: no Focus ranking before the admin sets one', !(await F.page.evaluate(() => [...document.querySelectorAll('.lb-seg button')].some((b) => b.textContent === 'Focus'))))

    // weekly lessons, set by the admin in the app
    // Admin tools is a page of its own: Weekly lessons is a row on it
    await OWNER.page.waitForSelector('[data-admin-row=admin-tools]', { timeout: 20_000 })
    await pressRow(OWNER.page, 'admin-tools')
    await OWNER.page.waitForSelector('#lb-admin-h', { timeout: 10_000 })
    await pressRow(OWNER.page, 'lessons')
    await OWNER.page.waitForSelector('.lb-focus-admin', { timeout: 20_000 })
    await until('the focus tool to load', () => OWNER.page.$('.lb-focus-admin input[type=checkbox]'))
    await OWNER.page.evaluate(() => document.querySelector('.lb-focus-admin .lb-check input').click())
    await OWNER.page.waitForSelector('.lb-focus-admin select', { timeout: 10_000 })
    await OWNER.page.select('.lb-focus-admin select', '2')
    await OWNER.page.evaluate(() => {
      const li = [...document.querySelectorAll('.lb-pick li')].find((l) => /^Lesson 3\b/.test(l.querySelector('label span')?.textContent.trim() ?? ''))
      li.querySelector('input').click()
    })
    await pressWhenReady(OWNER.page, 'Save lessons', '.lb-focus-admin button')
    const focus = await until('the saved focus', async () => { const r = await api(base, ownerCookie, 'GET', `/api/board/groups/${gid}/focus`); return r.json?.focus?.enabled ? r : null })
    check('server: the admin\'s weekly lessons are saved (lesson 2-3 only)', JSON.stringify(focus.json.focus.lessons) === JSON.stringify([FOCUS_LESSON]) && focus.json.canManage === true, JSON.stringify(focus.json))
    const asMember = await api(base, fCookie, 'GET', `/api/board/groups/${gid}/focus`)
    check('server: the friend sees the focus but cannot manage it; saving it as a member is refused', asMember.json?.focus?.enabled === true && asMember.json.canManage === false && (await api(base, fCookie, 'PUT', `/api/board/groups/${gid}/focus`, { enabled: true, lessons: ['1-1'], from: 'now' })).status === 403)
    const fb = (await api(base, fCookie, 'GET', `/api/board?group=${gid}&view=focus`)).json
    check('server: Focus board = XP in 2-3 only: friend 40 (rank 1), admin 0', fb.view === 'focus' && fb.me.xp === 40 && fb.me.rank === 1 && fb.rows.length === 2 && fb.rows[1].xp === 0, JSON.stringify(fb))
    await reopenFriends(F)
    await pressWhenReady(F.page, 'Focus', '.lb-seg button')
    await waitFn(F.page, () => document.querySelector('.lb-table caption')?.textContent.startsWith('Focus XP'), undefined, 15_000)
    const frow = await meRow(F.page)
    check('friend (Friends tab, Focus ranking): rank 1 with 40 XP (not the 60 of the week)', /^1\b/.test(frow) && /\b40\b/.test(frow) && !/\b60\b/.test(frow), frow)

    // ---- the admin pages against the real Worker: Members loads by itself and lists both people; Super admin tools lists everyone -----------------
    await press(OWNER.page, 'Back to Admin tools', '.lb-page > button')
    await OWNER.page.waitForSelector('#lb-admin-h', { timeout: 10_000 })
    await pressRow(OWNER.page, 'members')
    await waitFn(OWNER.page, () => document.querySelectorAll('.lb-members-list li').length >= 2, undefined, 20_000)
    const memTxt = await textOf(OWNER.page, '.lb-members-page')
    check('Admin tools > Members (real Worker): the list loads by itself with the owner and the friend, no button to press first', !/Show members|Load members/.test(memTxt) && (await OWNER.page.$$eval('.lb-members-list li', (l) => l.length)) === 2, memTxt)
    const everyone = await api(base, ownerCookie, 'GET', '/api/admin/users')
    check('server: the owner lists everyone (full emails), no-store; a member is refused (403)', everyone.status === 200 && /no-store/.test(everyone.headers.get('cache-control') ?? '') && everyone.json.users.some((u) => u.email === FRIEND) && (await api(base, fCookie, 'GET', '/api/admin/users')).status === 403, JSON.stringify(everyone.json).slice(0, 300))
    const fr = everyone.json.users.find((u) => u.email === FRIEND)
    check('server: the friend is shown as a member of Real Class who is on the board (listed), 2 members', fr?.groups?.length === 1 && fr.groups[0].name === 'Real Class' && fr.groups[0].memberCount === 2 && fr.boardStatus === 'listed' && fr.deviceCount >= 1 && fr.role === 'user', JSON.stringify(fr))
    await press(OWNER.page, 'Back to Admin tools', '.lb-page > button')
    await OWNER.page.waitForSelector('#lb-admin-h', { timeout: 10_000 })
    await press(OWNER.page, 'Back to Friends', '.lb-page > button')
    await OWNER.page.waitForSelector('[data-admin-row=super-tools]', { timeout: 15_000 })
    await pressRow(OWNER.page, 'super-tools')
    await OWNER.page.waitForSelector('#lb-super-h', { timeout: 10_000 })
    await pressRow(OWNER.page, 'people')
    await OWNER.page.waitForSelector('#lb-super-sub-h', { timeout: 10_000 })
    await waitFn(OWNER.page, () => document.querySelectorAll('.lb-people > li').length >= 2, undefined, 20_000)
    await typeInto(OWNER.page, '.lb-super-controls input[type=search]', FRIEND.split('@')[0])
    await waitFn(OWNER.page, () => document.querySelectorAll('.lb-people > li').length === 1, undefined, 20_000)
    await OWNER.page.evaluate(() => document.querySelector('.lb-person').click())
    await OWNER.page.waitForSelector('.lb-person-detail', { timeout: 10_000 })
    const pd = await textOf(OWNER.page, '.lb-person-detail')
    check('Super admin tools (real Worker): searching for the friend shows their full email, group, role and "On the board"', pd.includes(FRIEND) && /Real Class/.test(pd) && /2 members/.test(pd) && /On the board/.test(pd) && /Role User/.test(pd), pd)
    await press(OWNER.page, 'Back to Super admin tools', '.lb-page > button')
    await OWNER.page.waitForSelector('#lb-super-h', { timeout: 10_000 })
    await press(OWNER.page, 'Back to Friends', '.lb-page > button')

    // ---- (f) teacher access: ask in the app, the owner approves in the UI, the learner becomes an admin and creates a group -------------------------------
    const TD = await dev('teacher')
    await accountUp(TD)
    await signIn(TD, TEACHER)
    await waitFn(TD.page, () => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''))
    await chipIdle(TD.page)
    const tCookie = await cookieOf(TD)
    check('teacher access: a new learner is a plain user and the server refuses to create a group for them', (await api(base, tCookie, 'GET', '/api/account/me')).json?.role === 'user' && (await api(base, tCookie, 'POST', '/api/board/groups', { name: 'Sneaky' })).status === 403)
    check('teacher access: nothing is waiting for the owner yet', (await api(base, ownerCookie, 'GET', '/api/admin/teacher-requests')).json?.requests?.length === 0)
    await tab(TD.page, 'Friends')
    await TD.page.waitForSelector('section.ta-card', { timeout: 20_000 })
    check('teacher access: the learner sees Find your group first and the "Are you a teacher?" card last', /Find your group/.test(await textOf(TD.page, 'section.lb')) && await TD.page.evaluate(() => document.querySelector('section.lb').lastElementChild === document.querySelector('.ta-card')))
    await pressWhenReady(TD.page, 'Ask for teacher access', '.ta-card button')
    await TD.page.waitForSelector('.ta-card textarea', { timeout: 10_000 })
    await TD.page.type('.ta-card textarea', 'I teach Year 5 Mandarin')
    await pressWhenReady(TD.page, 'Send request', '.ta-card button')
    await TD.page.waitForSelector('.ta-card[data-state="pending"]', { timeout: 15_000 })
    const mine = await api(base, tCookie, 'GET', '/api/teacher/request')
    check('teacher access: the real Worker holds a pending request with the note', mine.json?.status === 'pending' && mine.json.note === 'I teach Year 5 Mandarin', JSON.stringify(mine.json))
    const queue = await api(base, ownerCookie, 'GET', '/api/admin/teacher-requests')
    check('teacher access: the owner (and only the owner) sees the full email, a nickname and the note', queue.json?.requests?.length === 1 && queue.json.requests[0].email === TEACHER && !!queue.json.requests[0].nickname && queue.json.requests[0].note === 'I teach Year 5 Mandarin' && (await api(base, tCookie, 'GET', '/api/admin/teacher-requests')).status === 403 && (await api(base, fCookie, 'GET', '/api/admin/teacher-requests')).status === 403, JSON.stringify(queue.json))
    // the owner, in the app
    await openSettings(OWNER.page, 'Account')
    await OWNER.page.waitForSelector('.acct-requests', { timeout: 20_000 })
    await waitFn(OWNER.page, (email) => (document.querySelector('.acct-requests')?.innerText ?? '').includes(email), TEACHER, 15_000)
    check('teacher access (owner UI): the request is listed with the email and note, and the heading counts it', /1 request waiting/.test(await textOf(OWNER.page, '.acct-requests h4')) && /I teach Year 5 Mandarin/.test(await textOf(OWNER.page, '.acct-requests')))
    await pressWhenReady(OWNER.page, `Approve, ${queue.json.requests[0].nickname}, ${TEACHER}`, '.acct-requests button')
    await waitFn(OWNER.page, () => /is now an admin/.test(document.querySelector('.acct-requests [role=status]')?.innerText ?? ''), undefined, 15_000)
    check('teacher access (owner UI): approving announces it and the list is empty', /No one is waiting/.test(await textOf(OWNER.page, '.acct-requests')))
    const after = await api(base, tCookie, 'GET', '/api/teacher/request')
    const meT = await api(base, tCookie, 'GET', '/api/board/me')
    check('server: the learner is now approved and can create groups (admin_grants holds the email)', after.json?.status === 'approved' && meT.json?.canCreateGroups === true && meT.json?.role === 'admin', JSON.stringify([after.json, meT.json?.role]))
    check('server: approving again changes nothing (idempotent)', (await api(base, ownerCookie, 'POST', `/api/admin/teacher-requests/${queue.json.requests[0].id}/approve`)).status === 200 && (await api(base, ownerCookie, 'GET', '/api/admin/admins')).json?.admins?.filter((a) => a.email === TEACHER).length === 1)
    // the learner's app switches to the teacher view when it comes back to the foreground, then creates a group
    await TD.page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await waitFn(TD.page, () => !document.querySelector('.ta-card') && [...document.querySelectorAll('form.lb-form')].some((f) => f.querySelector('h2')?.textContent === 'Create a group'), undefined, 20_000)
    check('teacher access: the learner Friends tab now offers Create a group and the request card is gone', true)
    await TD.page.evaluate(() => { const f = [...document.querySelectorAll('form.lb-form')].find((x) => x.querySelector('h2')?.textContent === 'Create a group'); f.querySelector('input').focus() })
    await TD.page.keyboard.type('Teacher Class')
    await pressWhenReady(TD.page, 'Create group', 'form.lb-form button')
    await TD.page.waitForSelector('.lb-code-panel .lb-link', { timeout: 15_000 })
    const tGroups = await api(base, tCookie, 'GET', '/api/admin/groups')
    check('teacher access: the new admin created a group through the app', tGroups.status === 200 && tGroups.json?.groups?.some((g) => g.name === 'Teacher Class' && g.mine === true), JSON.stringify(tGroups.json))

    // ---- (e) revoke, 401 handling, sign out, API negatives --------------------------------------------------------------------
    await accountUp(B)
    const aId = (await api(base, bCookie, 'GET', '/api/account/me')).json.devices.find((d) => !d.current).id
    await pressWhenReady(B.page, 'Remove unknown device', '.acct-devices button').catch(async () => {
      // the device label comes from the browser's user agent; remove the row that is not "This device"
      await B.page.evaluate(() => [...document.querySelectorAll('.acct-devices li')].find((li) => !li.querySelector('.acct-badge')).querySelector('button').click())
    })
    await until('the revoke on the server', async () => (await api(base, aCookie, 'GET', '/api/account/me')).status === 401)
    check('B revoked A\'s session: A\'s cookie now gets 401 from /api/account/me, B\'s still works', (await api(base, bCookie, 'GET', '/api/account/me')).status === 200 && (await api(base, bCookie, 'GET', '/api/account/me')).json.devices.every((d) => d.id !== aId))
    const cardsBefore = (await readStore(A.page, 'cards')).length
    await accountUp(A)
    await A.page.evaluate(() => window.dispatchEvent(new Event('online')))
    await press(A.page, 'Sync now', '.acct-syncrow button').catch(() => {})
    await waitFn(A.page, () => document.querySelector('section.account')?.dataset.status === 'expired' || !!document.querySelector('.acct-chip[data-state="signed-out-needed"]'), undefined, 20_000)
    check('A: the 401 is handled calmly: "Sign in again" banner, nothing deleted locally', /Sign in again/.test(await textOf(A.page, 'section.account')) && (await readStore(A.page, 'cards')).length === cardsBefore, (await textOf(A.page, 'section.account')).slice(0, 200))
    const pullsA = calls(A, '/api/sync/pull').length
    await A.page.evaluate(() => window.dispatchEvent(new Event('online')))
    await wait(1500)
    check('A: sync has stopped after the 401 (no further /api/sync/pull while expired)', calls(A, '/api/sync/pull').length <= pullsA + 1, `${pullsA} -> ${calls(A, '/api/sync/pull').length}`)
    await pressWhenReady(A.page, 'Sign in again', '.acct-banner button')
    await signIn(A, USER)
    await waitFn(A.page, () => /Signed in as/.test(document.querySelector('section.account')?.innerText ?? ''))
    await chipIdle(A.page)
    const a2 = await cookieOf(A)
    check('A signed in again: a fresh cookie, the old one stays dead, same account (2 devices)', !!a2 && a2 !== aCookie && (await api(base, a2, 'GET', '/api/account/me')).json?.devices?.length === 2 && (await api(base, aCookie, 'GET', '/api/account/me')).status === 401)
    // sign out on A
    const syncBefore = calls(A, '/api/sync/').length
    await pressWhenReady(A.page, 'Sign out', '.acct-signed .buttons button')
    await waitFn(A.page, () => /You are signed out/.test(document.querySelector('.acct-notice')?.innerText ?? ''), undefined, 15_000)
    check('A signed out: cookie cleared, server session gone, the sign-in marker removed', (await cookieOf(A)) === null && (await api(base, a2, 'GET', '/api/account/me')).status === 401 && (await A.page.evaluate(() => localStorage.getItem('tctrainer.auth'))) === null)
    check('A signed out: local study data untouched', (await readStore(A.page, 'cards')).length === cardsBefore && (await ticked(A.page)).includes('4-1'))
    await A.page.evaluate(() => { window.dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')) })
    await wait(1500)
    check('A signed out: no sync request is sent any more', calls(A, '/api/sync/').length === syncBefore, `${syncBefore} -> ${calls(A, '/api/sync/').length}`)
    check('B is unaffected by A leaving (still signed in, still synced)', (await cookieOf(B)) === bCookie && (await api(base, bCookie, 'GET', '/api/account/me')).status === 200)
    // API-level negatives against the real routes
    const noCookie = await api(base, null, 'GET', '/api/account/me')
    const noCsrf = await api(base, bCookie, 'POST', '/api/auth/logout', {}, { csrf: false })
    const junk = await api(base, 'not-a-real-token-not-a-real-token', 'GET', '/api/sync/pull?since=0')
    const memberAdmin = await api(base, fCookie, 'GET', '/api/admin/admins')
    check('API: no cookie 401, mutating call without X-TCT 403, junk cookie 401, a member cannot list admins (403)', noCookie.status === 401 && noCsrf.status === 403 && junk.status === 401 && memberAdmin.status === 403, JSON.stringify([noCookie.status, noCsrf.status, junk.status, memberAdmin.status]))
    check('API: the revoked/unknown session never reached the friend\'s data (board needs the friend\'s own cookie)', (await api(base, aCookie, 'GET', `/api/board?group=${gid}`)).status === 401)

    // ---- rate limits: the real limits (5 codes per address per hour, 20 per IP) were not touched by a normal session ----------------------
    const all = devices.flatMap((d) => d.net)
    const starts = all.filter((n) => n.path === '/api/auth/start').length
    check('rate limits: no 429 anywhere, no 5xx, and only the sign-ins this scenario needs asked for a code', !all.some((n) => n.status === 429 || n.status >= 500) && starts <= 6, `${starts} code requests; statuses ${JSON.stringify([...new Set(all.map((n) => n.status))])}`)
    const perPage = devices.map((d) => `${d.name}:${d.net.length}`).join(' ')
    check('no request storm: every device made under 150 API calls in the whole run', devices.every((d) => d.net.length < 150), perPage)
    console.log(`  API calls per device: ${perPage}; sign-in codes requested: ${starts}`)
  } catch (e) {
    // What each device was showing when it went wrong (screenshots land in e2e/artifacts/, text goes to the log).
    for (const d of devices) {
      await d.page.screenshot({ path: resolve(ARTIFACTS, `realworker-fail-${d.name}.png`) }).catch(() => {})
      console.log(`  [${d.name}] ${d.page.url()} :: ${(await d.page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 500)).catch(() => '?'))}`)
    }
    check('realworker suite ran to completion', false,(e?.stack ?? String(e)).split('\n').slice(0, 8).join(' | ') + ' || worker log tail: ' + worker.log().slice(-600).replace(/\s+/g, ' '))
  } finally {
    for (const d of devices) await d.ctx.close().catch(() => {})
    await worker.stop()
  }
  // 4xx answers (401 after a revoke, 403 for CSRF/forbidden calls) are logged by Chrome as console errors; they are this suite's expected negatives.
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 40[0134]/.test(errors[i])) errors.splice(i, 1)
  }
  console.log(`  (realworker total ${((Date.now() - t0) / 1000).toFixed(0)}s)`)
}
