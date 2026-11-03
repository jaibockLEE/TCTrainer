// Friends (leaderboard) screen against a FAKE server: puppeteer request interception answers /api/*, so no Worker is needed.
// The fake keeps an in-memory model (profile, groups, members, reports, scores) that follows the real routes' contract:
// opt-in, create group (code shown once), join with wrong/right code, board with ties and hidden rank, steady view, last week,
// report, owner remove/rotate/clear, leave, delete my data, offline cached board, flag off / signed out hide the tab, layout, screenshots.
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { ARTIFACTS, check, env, errors, newPage, wait } from './harness.mjs'

const TAG = 'LB'
const AVATARS = ['🦦', '🐼', '🦊', '🐯', '🦉', '🐙', '🦄', '🐢', '🦋', '🐬', '🦁', '🐸', '🐧', '🦒', '🐨', '🦔', '🐝', '🦜', '🐳', '🦀', '🐞', '🦥', '🐘', '🦩']
const CLASS_CODE = 'ABCD2345'
const NEW_CODE = 'KMNPQRST'
const ROTATED = 'WXYZ6789'
const key = (g, n) => createHash('sha256').update(`${g}:${n}`).digest('hex').slice(0, 16)

const mondayOf = (ms) => {
  const d = new Date(ms)
  const dow = (d.getUTCDay() + 6) % 7
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow)).toISOString().slice(0, 10)
}
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)

// name, avatar, xp, days, last-week xp, last-week days
const OTHERS = [
  ['Calm Panda', '🐼', 320, 6, 200, 5], ['Quick Fox', '🦊', 310, 5, 220, 4], ['Gentle Owl', '🦉', 310, 5, 100, 3], ['Bright Tiger', '🐯', 280, 5, 90, 3],
  ['Happy Frog', '🐸', 260, 4, 80, 3], ['Kind Whale', '🐳', 240, 4, 70, 2], ['Brave Crab', '🦀', 200, 4, 60, 2], ['Merry Duck', '🐧', 180, 3, 50, 2],
  ['Soft Koala', '🐨', 150, 3, 40, 2], ['Wise Turtle', '🐢', 120, 2, 30, 1], ['Sunny Bee', '🐝', 90, 2, 20, 1], ['Lucky Ladybug', '🐞', 80, 2, 10, 1],
  ['Tiny Hedgehog', '🦔', 60, 1, 5, 1], ['Slow Sloth', '🦥', 30, 1, 0, 0],
]

// Focus XP this week / last week, in the same order as OTHERS (two ties at the top, a tie lower down, zeros at the bottom).
const FX = [90, 90, 60, 0, 40, 40, 30, 20, 10, 10, 5, 0, 0, 0]
const LAST_FX = [10, 20, 0, 30, 0, 5, 0, 0, 0, 0, 0, 0, 0, 0]
const MAX_FOCUS = 5
const LESSON_ID = /^[1-9]\d?-[1-9]\d?$/

/** One fake backend per page. `s` is its mutable state (read it in checks).
 *  focus: lesson ids the class group (already joined by code ABCD2345) has as its weekly focus; ownClass: the signed-in admin owns that group. */
export function installFake(page, { leaderboard = true, signedIn = true, customNames = false, role = 'admin', focus = null, ownClass = false, hiddenMember = false } = {}) {
  const s = {
    leaderboard, signedIn, customNames, role, admins: [{ email: 'teacher@example.com', signedUp: true, since: 1 }], offline: false, rateLimited: false, calls: [], codeSeen: new Set(),
    profile: { visible: false, showRank: true, custom: null, avatar: '🦦', nick: 'Brave Otter' },
    me: { xp: 70, days: 2, lastXp: 55, lastDays: 4, fx: 25, lastFx: 10 },
    groups: [], // {id, name, code, members:[{key,nick,avatar,role,reported,xp,days,lastXp,lastDays,me}]}
  }
  const reply = (req, status, body) => req.respond({ status, contentType: 'application/json', headers: { 'Cache-Control': 'no-store' }, body: JSON.stringify(body) })
  const joinClass = () => {
    const id = 'grp-class3b-001'
    const g = {
      id, name: 'Class 3B', code: CLASS_CODE,
      members: [
        ...OTHERS.map(([n, a, xp, days, lx, ld], i) => ({ key: key(id, n), nick: n, avatar: a, role: 'member', reported: false, xp, days, lastXp: lx, lastDays: ld, fx: FX[i], lastFx: LAST_FX[i] })),
      ],
      focus: focus ? { enabled: true, lessons: focus } : { enabled: false, lessons: [] },
      ownerMe: ownClass || undefined,
    }
    return g
  }
  const classGroup = joinClass()
  if (hiddenMember) s.groups.push(classGroup) // a member from before joins were visible by default: in the group, profile still hidden
  const meKey = (g) => key(g.id, 'me')
  const nickOf = () => s.profile.custom ?? s.profile.nick
  const canManage = (g) => s.role === 'super' || (s.role === 'admin' && !!g.ownerMe)
  const memberFocus = (g) => (g.focus?.enabled ? { enabled: true, lessons: g.focus.lessons } : { enabled: false, lessons: [] })
  const groupJson = (g) => ({ id: g.id, name: g.name, role: g.ownerMe ? 'owner' : 'member', memberCount: g.members.length + 1, canManage: canManage(g), focus: memberFocus(g) })
  // What GET/PUT /focus answer: admins see the saved list even while it is off, and a change saved for next week.
  const focusBody = (g) => ({
    week: mondayOf(Date.now()), canManage: canManage(g),
    focus: canManage(g) ? { ...(g.focus ?? { enabled: false, lessons: [] }), from: mondayOf(Date.now()) } : memberFocus(g),
    ...(canManage(g) && g.upcoming ? { upcoming: g.upcoming } : {}),
  })
  const profileJson = () => ({ visible: s.profile.visible, showRank: s.profile.showRank, nickname: nickOf(), defaultNickname: s.profile.nick, customNickname: s.profile.custom !== null, avatar: s.profile.avatar, customNamesAllowed: s.customNames })
  const board = (g, week, view) => {
    const cur = mondayOf(Date.now())
    const last = week !== cur
    if (view === 'focus' && !g.focus?.enabled) {
      return { group: { id: g.id, name: g.name, memberCount: 0 }, week, view, generatedAt: Date.now(), focus: { enabled: false, lessons: [] }, rows: [], me: { key: '', nickname: '', avatar: '', xp: 0, visible: false, showRank: true } }
    }
    const val = (m) => (view === 'focus' ? { xp: (last ? m.lastFx : m.fx) ?? 0, days: 0 } : { xp: last ? m.lastXp : m.xp, days: last ? m.lastDays : m.days })
    const entries = g.members.filter((m) => !m.hidden).map((m) => ({ key: m.key, nickname: m.nick, avatar: m.avatar, ...val(m), isMe: false }))
    const mine = { key: meKey(g), nickname: nickOf(), avatar: s.profile.avatar, ...(view === 'focus' ? { xp: last ? s.me.lastFx : s.me.fx, days: 0 } : { xp: last ? s.me.lastXp : s.me.xp, days: last ? s.me.lastDays : s.me.days }), isMe: true }
    if (s.profile.visible) entries.push(mine)
    const cmp = (a, b) => (view === 'steady' ? b.days - a.days || b.xp - a.xp : view === 'focus' ? b.xp - a.xp : b.xp - a.xp || b.days - a.days)
    entries.sort((a, b) => cmp(a, b) || (a.key < b.key ? -1 : 1))
    entries.forEach((e, i) => { e.rank = i > 0 && cmp(entries[i - 1], e) === 0 ? entries[i - 1].rank : i + 1 })
    const out = (e, withRank) => ({ ...(withRank ? { rank: e.rank } : {}), key: e.key, nickname: e.nickname, avatar: e.avatar, xp: e.xp, ...(view === 'focus' ? {} : { activeDays: e.days }), isMe: e.isMe })
    let rows
    if (!s.profile.showRank) rows = s.profile.visible ? [out(mine, false)] : []
    else {
      const idx = entries.findIndex((e) => e.isMe)
      const pick = new Set()
      for (let i = 0; i < Math.min(10, entries.length); i++) pick.add(i)
      if (idx >= 10) { pick.add(idx - 1); pick.add(idx); if (idx + 1 < entries.length) pick.add(idx + 1) }
      rows = [...pick].sort((a, b) => a - b).map((i) => out(entries[i], true))
    }
    const meE = entries.find((e) => e.isMe)
    return {
      group: { id: g.id, name: g.name, memberCount: g.members.length + 1, shownCount: entries.length }, week, view, generatedAt: Date.now(), ...(view === 'focus' ? { focus: memberFocus(g) } : {}), rows,
      me: { key: mine.key, nickname: mine.nickname, avatar: mine.avatar, xp: mine.xp, ...(view === 'focus' ? {} : { activeDays: mine.days }), visible: s.profile.visible, showRank: s.profile.showRank, ...(s.profile.showRank && s.profile.visible ? { rank: meE.rank } : {}) },
    }
  }

  page.on('request', (req) => {
    const url = new URL(req.url())
    if (!url.pathname.startsWith('/api/')) return req.continue()
    if (s.offline) return req.abort('internetdisconnected')
    const m = req.method()
    const h = req.headers()
    let body = {}
    try { body = req.postData() ? JSON.parse(req.postData()) : {} } catch { /* not JSON */ }
    const p = url.pathname
    s.calls.push({ m, path: p, query: Object.fromEntries(url.searchParams), body, tct: h['x-tct'] })
    if (p === '/api/config') return reply(req, 200, { accounts: true, leaderboard: s.leaderboard })
    // Sign-in for the invite suite (invite.mjs): code 123456 signs in; sync is an empty account that accepts every push.
    if (p === '/api/auth/start') return reply(req, 200, { ok: true })
    if (p === '/api/auth/verify') {
      if (body.code !== '123456') return reply(req, 400, { error: 'bad_code', message: "That code didn't work or has expired." })
      s.signedIn = true
      return reply(req, 200, { ok: true, user: { id: 'u1', email: body.email }, isNew: false })
    }
    if (p === '/api/sync/pull') return s.signedIn ? reply(req, 200, { pages: [], seq: 0, more: false, epoch: 1 }) : reply(req, 401, { error: 'unauthorized' })
    if (p === '/api/sync/push') return s.signedIn ? reply(req, 200, { pages: (body.pages ?? []).map((x) => ({ kind: x.kind, page: x.page, status: 'ok', rev: 1 })), seq: 1, epoch: 1 }) : reply(req, 401, { error: 'unauthorized' })
    if (p === '/api/account/me') {
      return s.signedIn ? reply(req, 200, { email: 'a***@example.com', createdAt: Date.now(), devices: [], role: s.role }) : reply(req, 401, { error: 'unauthorized' })
    }
    if (p === '/api/admin/groups') {
      if (!s.signedIn) return reply(req, 401, { error: 'unauthorized' })
      if (s.role === 'user') return reply(req, 403, { error: 'forbidden', message: 'Only group admins can manage groups' })
      const mine = s.groups.filter((g) => canManage(g)).map((g) => ({ id: g.id, name: g.name, memberCount: g.members.length + 1, created: 1, mine: !!g.ownerMe }))
      // The owner also sees a group somebody else made and that they are not in.
      const others = s.role === 'super' ? [{ id: 'g-someone-else', name: 'Class 9Z', memberCount: 7, created: 0, mine: false }] : []
      return reply(req, 200, { role: s.role, groups: [...mine, ...others] })
    }
    if (p === '/api/admin/admins') {
      if (!s.signedIn) return reply(req, 401, { error: 'unauthorized' })
      if (s.role !== 'super') return reply(req, 403, { error: 'forbidden', message: 'Only the owner can change who is an admin' })
      if (m === 'GET') return reply(req, 200, { superAdmin: 'owner@example.com', admins: s.admins, limit: 100 })
      if (m !== 'GET' && h['x-tct'] !== '1') return reply(req, 403, { error: 'forbidden' })
      const email = String(body.email ?? '').trim().toLowerCase()
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return reply(req, 400, { error: 'bad_request' })
      if (m === 'POST') {
        if (!s.admins.some((a) => a.email === email)) s.admins.push({ email, signedUp: false, since: Date.now() })
        return reply(req, 200, { ok: true, email, role: 'admin', signedUp: false })
      }
      if (m === 'DELETE') { s.admins = s.admins.filter((a) => a.email !== email); return reply(req, 200, { ok: true }) }
    }
    if (!p.startsWith('/api/board')) return reply(req, 404, { error: 'not_found' })
    if (!s.leaderboard) return reply(req, 404, { error: 'not_found' })
    if (!s.signedIn) return reply(req, 401, { error: 'unauthorized' })
    if (m !== 'GET' && h['x-tct'] !== '1') return reply(req, 403, { error: 'forbidden' })
    if (p === '/api/board/me' && m === 'GET') {
      return reply(req, 200, { role: s.role, canCreateGroups: s.role !== 'user', profile: profileJson(), avatars: AVATARS, groups: s.groups.map(groupJson), week: { start: mondayOf(Date.now()), xp: s.me.xp, activeDays: s.me.days }, limits: { maxGroups: 5, memberCap: 60 } })
    }
    if (p === '/api/board/me' && m === 'DELETE') {
      s.groups = []; s.profile = { visible: false, showRank: true, custom: null, avatar: '🦦', nick: 'Brave Otter' }
      return reply(req, 200, { ok: true })
    }
    if (p === '/api/board/profile' && m === 'PUT') {
      if ('visible' in body) s.profile.visible = body.visible
      if ('showRank' in body) s.profile.showRank = body.showRank
      if (body.avatar) s.profile.avatar = body.avatar
      if ('nickname' in body) s.profile.custom = body.nickname || null
      return reply(req, 200, { profile: profileJson() })
    }
    if (p === '/api/board/groups' && m === 'POST') {
      if (s.role === 'user') return reply(req, 403, { error: 'forbidden', message: 'Only group admins can create groups. Ask your teacher for a code and use Join with a code' })
      const id = 'grp-club-' + (s.groups.length + 1) + '-xyz'
      const g = { id, name: body.name, code: NEW_CODE, ownerMe: true, members: [
        { key: key(id, 'Calm'), nick: 'Calm Panda', avatar: '🐼', role: 'member', reported: false, xp: 10, days: 1, lastXp: 0, lastDays: 0 },
        { key: key(id, 'Odd'), nick: 'Odd Fox', avatar: '🦊', role: 'member', reported: true, xp: 20, days: 1, lastXp: 0, lastDays: 0 },
      ] }
      if (s.groups.length === 0) s.profile.visible = true // a group admin starts out visible
      s.groups.push(g)
      return reply(req, 201, { group: groupJson(g), code: NEW_CODE })
    }
    if (p === '/api/board/join' && m === 'POST') {
      if (s.rateLimited) return reply(req, 429, { error: 'rate_limited', message: 'Too many tries.' })
      const code = String(body.code ?? '')
      const g = [classGroup, ...s.groups].find((x) => x.code === code)
      if (!g) return reply(req, 400, { error: 'bad_code', message: 'That code did not work' })
      if (!s.groups.includes(g)) { s.groups.push(g); s.profile.visible = body.visible !== false } // new members are shown unless they chose to hide
      return reply(req, 200, { group: groupJson(g) })
    }
    const foc = /^\/api\/board\/groups\/([^/]+)\/focus$/.exec(p)
    if (foc) {
      const g = s.groups.find((x) => x.id === foc[1])
      if (!g) return reply(req, 403, { error: 'forbidden' })
      if (m === 'GET') return reply(req, 200, focusBody(g))
      if (m === 'PUT') {
        if (!canManage(g)) return reply(req, 403, { error: 'forbidden', message: 'Only group admins can manage this group' })
        const lessons = [...new Set(Array.isArray(body.lessons) ? body.lessons : [])].filter((x) => LESSON_ID.test(x))
        if (typeof body.enabled !== 'boolean' || (body.enabled && (lessons.length < 1 || lessons.length > MAX_FOCUS)) || (body.from !== 'now' && body.from !== 'next')) return reply(req, 400, { error: 'bad_request' })
        const next = { enabled: body.enabled, lessons }
        if (body.from === 'now') { g.focus = next; g.upcoming = undefined } else g.upcoming = { ...next, from: addDays(mondayOf(Date.now()), 7) }
        return reply(req, 200, focusBody(g))
      }
    }
    const act = /^\/api\/board\/groups\/([^/]+)\/(leave|rotate-code|invite|report|members)$/.exec(p)
    if (act) {
      const g = s.groups.find((x) => x.id === act[1])
      if (!g) return reply(req, 404, { error: 'not_found' })
      if (act[2] === 'leave') { s.groups = s.groups.filter((x) => x !== g); return reply(req, 200, { ok: true }) }
      if (act[2] === 'report') {
        const t = g.members.find((x) => x.key === body.key)
        if (!t) return reply(req, 404, { error: 'not_found' })
        t.reported = true
        return reply(req, 200, { ok: true })
      }
      if (!canManage(g)) return reply(req, 403, { error: 'forbidden', message: 'Only group admins can manage this group' })
      if (act[2] === 'rotate-code') { g.code = ROTATED; g.noEnc = false; return reply(req, 200, { code: ROTATED }) }
      if (act[2] === 'invite') return reply(req, 200, g.noEnc ? { available: false } : { available: true, code: g.code })
      return reply(req, 200, { members: [{ key: meKey(g), nickname: nickOf(), avatar: s.profile.avatar, role: 'owner', reported: false, isMe: true }, ...g.members.map((x) => ({ key: x.key, nickname: x.nick, avatar: x.avatar, role: x.role, reported: x.reported, isMe: false }))] })
    }
    const mem = /^\/api\/board\/groups\/([^/]+)\/members\/([^/]+)(\/clear-report)?$/.exec(p)
    if (mem) {
      const g = s.groups.find((x) => x.id === mem[1])
      const t = g?.members.find((x) => x.key === mem[2])
      if (!g || !t) return reply(req, 404, { error: 'not_found' })
      if (mem[3]) t.reported = false
      else g.members = g.members.filter((x) => x !== t)
      return reply(req, 200, { ok: true })
    }
    if (p === '/api/board' && m === 'GET') {
      const g = s.groups.find((x) => x.id === url.searchParams.get('group'))
      if (!g) return reply(req, 404, { error: 'not_found' })
      const week = url.searchParams.get('week') ?? mondayOf(Date.now())
      const v = url.searchParams.get('view')
      return reply(req, 200, board(g, week, v === 'steady' ? 'steady' : v === 'focus' ? 'focus' : 'xp'))
    }
    return reply(req, 404, { error: 'not_found' })
  })
  return s
}

const tab = (page, label) => page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label)
const click = async (page, label, sel = '.lb button') => {
  const ok = await page.evaluate((label, sel) => {
    const b = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === label || e.getAttribute('aria-label') === label)
    if (!b || b.disabled) return false
    b.scrollIntoView({ block: 'center' }); b.click(); return true
  }, label, sel)
  if (!ok) throw new Error(`no enabled "${label}" button`)
}
const lbText = (page) => page.$eval('section.lb', (e) => e.innerText.replace(/\s+/g, ' ')).catch(() => null)
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const waitFor = (page, fn, arg, t = 6000) => page.waitForFunction(fn, { timeout: t }, arg)
const waitText = (page, re, sel = 'section.lb') => waitFor(page, (a) => new RegExp(a.src).test(document.querySelector(a.sel)?.innerText ?? ''), { src: re.source, sel })
const tabLabels = (page) => page.$$eval('nav.tabs button', (bs) => bs.map((b) => b.textContent))
const focusedId = async (page) => { await wait(120); return page.evaluate(() => document.activeElement?.id ?? '') }
const snap = async (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `board-${name}.png`), fullPage: true })

async function open(page, opts) {
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  // These tests are about Friends/Settings, not the first-launch screen (see landing.mjs).
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped') } catch { /* ignore */ } })
  const s = installFake(page, opts)
  await page.goto(env.base + '/', { waitUntil: 'networkidle0' })
  return s
}

export async function board() {
  console.log('\n== Friends: opt-in, groups, board, settings, offline, flags, layout ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length

  // ---- tab visibility: flag off, signed out -------------------------------------------------------------
  {
    const page = await newPage(ctx, { tag: TAG })
    await open(page, { leaderboard: false })
    await wait(300)
    check('flag off: tab bar stays at 3 tabs, no Friends', JSON.stringify(await tabLabels(page)) === '["Study","Progress","Settings"]', JSON.stringify(await tabLabels(page)))
    await page.close()
  }
  {
    const page = await newPage(ctx, { tag: TAG })
    await open(page, { signedIn: false })
    await wait(300)
    check('signed out (leaderboard flag on): no Friends tab', JSON.stringify(await tabLabels(page)) === '["Study","Progress","Settings"]', JSON.stringify(await tabLabels(page)))
    await page.close()
  }

  // ---- first visit ----------------------------------------------------------------------------------------
  const page = await newPage(ctx, { tag: TAG })
  const fake = await open(page)
  await waitFor(page, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
  check('signed in + flag on: the tab bar has 4 tabs including Friends', JSON.stringify(await tabLabels(page)) === '["Study","Progress","Friends","Settings"]', JSON.stringify(await tabLabels(page)))
  const tabBox = await page.$$eval('nav.tabs button', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return { l: r.left, r: r.right, h: r.height, sw: b.scrollWidth, cw: b.clientWidth } }))
  check('tab bar at 390: targets at least 44px, no overlap, no clipped labels', tabBox.every((b, i) => b.h >= 43.5 && b.sw <= b.cw + 1 && (i === 0 || b.l >= tabBox[i - 1].r - 0.5)), JSON.stringify(tabBox))
  await tab(page, 'Friends')
  await page.waitForSelector('section.lb #lb-step-h', { timeout: 6000 })
  let t = await lbText(page)
  check('intro: the plain-language explanation, off until turned on', /Compare your weekly practice with a small group\. Only your nickname, emoji, weekly XP and active days are shown to group members\. Never your email or real name\. Off until you turn it on\./.test(t ?? ''), t ?? '')
  check('intro: generated default nickname shown, no custom-name field (not allowed)', /Brave Otter/.test(t ?? '') && !(await page.$('.lb-profile input:not([type=radio])')))
  check('intro: 24 emoji in a radio group, the current one selected', (await page.$$eval('.lb-emoji input', (is) => is.length)) === 24 && (await page.$eval('.lb-emoji input:checked', (i) => i.value)) === '🦦')
  check('intro: nothing is fetched about other people and nothing opted in yet', fake.profile.visible === false && !fake.calls.some((c) => c.path === '/api/board' && c.m === 'GET'))
  check('intro: explicit "Turn on and join a group" button, 44px', await page.evaluate(() => { const b = [...document.querySelectorAll('.lb button')].find((x) => x.textContent === 'Turn on and join a group'); return !!b && b.getBoundingClientRect().height >= 43.5 }))
  await snap(page, 'intro-light-390')
  await page.click('.lb-emoji:nth-child(2) input').catch(() => page.evaluate(() => document.querySelectorAll('.lb-emoji input')[1].click()))
  await click(page, 'Turn on and join a group')
  await waitText(page, /Find your group/)
  const put = fake.calls.find((c) => c.path === '/api/board/profile')
  check('turning on sends PUT {visible:true, avatar} with X-TCT', put?.m === 'PUT' && put.body.visible === true && put.body.avatar === '🐼' && put.tct === '1', JSON.stringify(put))
  check('focus moves to the new step heading after turning on', (await focusedId(page)) === 'lb-step-h')
  check('after turning on: both "Join with a code" and "Create a group" are offered', /Join with a code/.test((await lbText(page)) ?? '') && /Create a group/.test((await lbText(page)) ?? ''))
  await snap(page, 'groups-light-390')

  // ---- join with a wrong then the right code ---------------------------------------------------------------
  await page.type('.lb-code', 'wxyz 2345')
  const typed = await page.$eval('.lb-code', (i) => i.value)
  check('code input is forgiving: lowercase and a space become "WXYZ 2345"', typed === 'WXYZ 2345', typed)
  check('auto-advance: after the 8th character focus moves to the Join button', await waitFor(page, () => document.activeElement?.textContent === 'Join group').then(() => true, () => false))
  await click(page, 'Join group')
  await waitText(page, /That code did not work/)
  check('wrong code: one constant calm message, nothing joined', fake.groups.length === 0 && (await page.$('.lb [role=alert]')) !== null)
  fake.rateLimited = true
  await click(page, 'Join group')
  await waitText(page, /Too many tries, wait a little/)
  check('429: "Too many tries, wait a little and try again"', true)
  fake.rateLimited = false
  await page.$eval('.lb-code', (i) => i.select()); await page.keyboard.press('Backspace')
  await page.type('.lb-code', 'abcd-2345')
  const sm = await page.$eval('.lb-showme', (e) => ({ text: e.innerText.replace(/\s+/g, ' '), ticked: e.querySelector('input').checked, h: e.querySelector('label').getBoundingClientRect().height }))
  check('join form: the "Show me" box is ticked by default with the nickname, emoji, email promise and Settings hint', sm.ticked && /Show me on this group's board as Brave Otter 🐼 \(your email is never shown\)\. You can hide yourself any time in Friends → Settings\./.test(sm.text) && sm.h >= 43.5, JSON.stringify(sm))
  check('join form: no leftover "you stay hidden" wording', !/stay hidden|keeps you hidden/i.test((await lbText(page)) ?? ''))
  await click(page, 'Join group')
  await page.waitForSelector('table.lb-table', { timeout: 6000 })
  const join = fake.calls.filter((c) => c.path === '/api/board/join').pop()
  check('right code sent normalised as ABCD2345 with X-TCT, and visible:true', join.body.code === 'ABCD2345' && join.body.visible === true && join.tct === '1', JSON.stringify(join.body))
  check('joined and shown: the board lists the other members', (await page.$$eval('table.lb-table tbody th[scope=row]', (r) => r.length)) >= 10)
  check('joined: focus moves to the board heading and the live region announces it', (await focusedId(page)) === 'lb-step-h' && /You joined Class 3B/.test(await page.$eval('.lb-notice[role=status][aria-live=polite]', (e) => e.textContent)))

  // ---- the board ---------------------------------------------------------------------------------------------
  t = await lbText(page)
  check('board: group name, member count, week and view controls', /Class 3B/.test(t ?? '') && /15 members, 15 shown on the board/.test(t ?? '') && /Weekly XP/.test(t ?? '') && /Steady learners/.test(t ?? ''))
  check('board: supportive copy and no loss / pressure words', /This week you have earned 70 XP and practised on 2 of 7 days/.test(t ?? '') && !/overtaken|demot|relegat|lost|losing|hurry|ends in|countdown|left to/i.test(t ?? ''), t ?? '')
  const tbl = await page.evaluate(() => {
    const tb = document.querySelector('table.lb-table')
    const rows = [...tb.tBodies[0].rows].map((r) => ({
      cls: r.className, rank: r.querySelector('td.lb-rank')?.textContent ?? null, name: r.querySelector('th[scope=row]')?.textContent ?? null, tds: [...r.cells].map((c) => c.textContent),
    }))
    return {
      caption: tb.caption?.textContent, ths: [...tb.tHead.rows[0].cells].map((c) => c.scope + ':' + c.textContent), rows,
      rowHeaders: tb.querySelectorAll('tbody th[scope=row]').length,
    }
  })
  const data = tbl.rows.filter((r) => r.name)
  check('table: a real <table> with a caption, column headers and a row header per row', !!tbl.caption && tbl.ths.some((h) => h === 'col:Learner') && tbl.rowHeaders === data.length, JSON.stringify(tbl.ths))
  check('table: ranks are plain text, ties share a rank (2, 2 then 4)', data[1].rank === '2' && data[2].rank === '2' && data[3].rank === '4', JSON.stringify(data.slice(0, 4).map((r) => r.rank)))
  check('table: top 10, a "learners next to you" separator, then the neighbours around You', data.length === 13 && tbl.rows.some((r) => /next to you/.test(r.tds[0] ?? '')) && data[11].name.includes('(You)'), JSON.stringify(tbl.rows.map((r) => r.name ?? r.tds[0])))
  const youRow = data.find((r) => r.name.includes('(You)'))
  check('your row is marked by text "(You)" and rank 13, not by colour alone', !!youRow && youRow.rank === '13' && youRow.cls === 'lb-me', JSON.stringify(youRow))
  check('your row has aria-current', await page.$eval('tr.lb-me', (r) => r.getAttribute('aria-current') === 'true'))
  check('days shown as "N of 7"', data[0].tds.some((c) => c === '6 of 7'))
  check('"as of" time and a Refresh button', /As of (just now|\d+ minutes? ago)/.test(t ?? '') && /Refresh/.test(t ?? ''), t ?? '')
  check('the position line is plain and neutral', /You are number 13 of 15 in the group\./.test(t ?? ''), t ?? '')
  const boardCall = fake.calls.find((c) => c.path === '/api/board' && c.m === 'GET')
  check('GET /api/board sent group and view, no week for "this week"', boardCall.query.group === 'grp-class3b-001' && boardCall.query.view === 'xp' && boardCall.query.week === undefined, JSON.stringify(boardCall.query))
  check('every row has a Report button for others, none for You', (await page.$$eval('tbody tr', (rs) => rs.filter((r) => r.querySelector('th[scope=row]')).every((r) => !!r.querySelector('.lb-report') === !r.classList.contains('lb-me')))))
  check('report buttons are 44px wide and tall', await page.$$eval('.lb-report', (bs) => bs.every((b) => { const r = b.getBoundingClientRect(); return r.width >= 43.5 && r.height >= 43.5 })))
  await snap(page, 'board-light-390')

  // steady view
  await click(page, 'Steady learners')
  await waitFor(page, () => document.querySelector('.lb-seg button[aria-pressed=true]')?.textContent === 'Steady learners')
  await waitFor(page, () => document.querySelector('.lb-table caption')?.textContent.startsWith('Days practised'))
  const steady = fake.calls.filter((c) => c.path === '/api/board' && c.query.view === 'steady')
  check('steady view requests view=steady and the caption says "Days practised"', steady.length >= 1)
  const firstRow = await page.$eval('tbody tr', (r) => r.cells[1].textContent + '|' + r.cells[3].textContent)
  check('steady view puts the most active days first', /Calm Panda/.test(firstRow) && /6 of 7/.test(firstRow), firstRow)
  await click(page, 'Weekly XP')

  // last week
  await page.select('.lb-controls select', await page.$eval('.lb-controls select option:nth-child(2)', (o) => o.value))
  await waitText(page, /Last week you earned 55 XP/)
  const lw = fake.calls.filter((c) => c.path === '/api/board' && c.query.week).pop()
  check('last week: sends the previous Monday and says "Last week you earned 55 XP"', /^\d{4}-\d\d-\d\d$/.test(lw.query.week), JSON.stringify(lw.query))
  check('week selector offers this week, last week and 7 more (8 back)', (await page.$$eval('.lb-controls select option', (o) => o.map((x) => x.textContent))).length === 9)
  await page.select('.lb-controls select', '')
  await waitText(page, /This week you have earned 70 XP/)

  // report a nickname
  await click(page, 'Report the nickname Calm Panda')
  t = await lbText(page)
  check('report: asks to confirm in neutral words, safe button focused first', /Report the nickname .Calm Panda. to the group owner\? They will see it was reported and can take a look\./.test(t ?? '') && (await page.evaluate(() => document.activeElement?.textContent === 'Cancel')), t ?? '')
  await click(page, 'Cancel')
  check('cancel sends nothing', !fake.calls.some((c) => c.path.endsWith('/report')))
  await click(page, 'Report the nickname Calm Panda')
  await click(page, 'Report nickname')
  await waitText(page, /Thanks\. The group owner can take a look/)
  const rep = fake.calls.find((c) => c.path === '/api/board/groups/grp-class3b-001/report')
  check('report sends POST {key} with X-TCT and thanks the reporter calmly', rep?.body.key === key('grp-class3b-001', 'Calm Panda') && rep.tct === '1', JSON.stringify(rep))

  // refresh button respects the one-minute throttle
  const before = fake.calls.filter((c) => c.path === '/api/board' && c.m === 'GET').length
  await click(page, 'Refresh')
  await waitText(page, /Already up to date/)
  check('Refresh within a minute does not hit the server', fake.calls.filter((c) => c.path === '/api/board' && c.m === 'GET').length === before)
  await page.evaluate(() => { const o = Date.now; Date.now = () => o() + 61_000 })
  await click(page, 'Refresh')
  await waitText(page, /Updated\./)
  check('after a minute Refresh fetches again', fake.calls.filter((c) => c.path === '/api/board' && c.m === 'GET').length > before)

  // ---- hide my rank ---------------------------------------------------------------------------------------------
  await click(page, 'Settings')
  await waitText(page, /Friends settings/)
  check('settings: focus moves to the settings heading', (await focusedId(page)) === 'lb-step-h')
  t = await lbText(page)
  check('settings: show me / hide my rank / nickname and emoji / leave / delete are all there', /Show me to my group/.test(t ?? '') && /Hide my rank/.test(t ?? '') && /Nickname and emoji/.test(t ?? '') && /Leave group/.test(t ?? '') && /Delete my leaderboard data/.test(t ?? ''), t ?? '')
  await snap(page, 'settings-light-390')
  await page.evaluate(() => [...document.querySelectorAll('.lb-check')].find((l) => /Hide my rank/.test(l.textContent)).querySelector('input').click())
  await waitText(page, /Your rank is hidden/)
  check('hide my rank sends showRank:false', fake.calls.some((c) => c.path === '/api/board/profile' && c.body.showRank === false))
  await click(page, 'Back to board')
  await waitFor(page, () => document.querySelectorAll('table.lb-table tbody tr th[scope=row]').length === 1)
  t = await lbText(page)
  check('rank hidden: only my own row, no rank column, "Your rank is hidden"', /Your rank is hidden/.test(t ?? '') && !(await page.$('td.lb-rank')) && !/next to you/.test(t ?? ''), t ?? '')
  await snap(page, 'board-hidden-rank-light-390')
  await click(page, 'Settings')
  await waitText(page, /Friends settings/)
  await page.evaluate(() => [...document.querySelectorAll('.lb-check')].find((l) => /Hide my rank/.test(l.textContent)).querySelector('input').click())
  await waitText(page, /Your rank is shown/)
  // visibility off then on
  await page.evaluate(() => [...document.querySelectorAll('.lb-check')].find((l) => /Show me to my group/.test(l.textContent)).querySelector('input').click())
  await waitText(page, /You are hidden from your group/)
  await click(page, 'Back to board')
  await waitText(page, /hidden from your group/)
  check('hidden member: the one-time card says others cannot see them yet and offers both choices (44px)', /Other members can't see you on the board yet\./.test((await lbText(page)) ?? '') && /Show me on the board/.test((await lbText(page)) ?? '') && /Keep me hidden/.test((await lbText(page)) ?? '') && await page.$$eval('.lb-banner button', (bs) => bs.length === 2 && bs.every((b) => b.getBoundingClientRect().height >= 43.5)))
  check('hidden member: the header counts one member not shown, without naming anyone', /15 members, 14 shown on the board/.test((await lbText(page)) ?? ''))
  await click(page, 'Show me on the board')
  await waitFor(page, () => document.querySelector('table.lb-table td.lb-rank'))
  check('showing me again puts the ranked board back', fake.profile.visible === true)

  // ---- create a group: the code is shown once -------------------------------------------------------------------
  await click(page, 'Settings')
  await waitText(page, /Friends settings/)
  await click(page, 'Join or create another group')
  await waitText(page, /Add another group/)
  await page.type('.lb-form:nth-of-type(2) input', 'Study Club')
  await click(page, 'Create group')
  await page.waitForSelector('.lb-code-panel', { timeout: 6000 })
  t = await lbText(page)
  const link = (code) => `${env.base}/#join=${code}`
  check('new group: panel shows the invite link (built from this origin), the join code, copy buttons and Done', (await page.$eval('.lb-code-shown', (i) => i.value)) === 'KMNP QRST' && (await page.$eval('.lb-link', (i) => i.value)) === link('KMNPQRST') && /Copy code/.test(t ?? '') && /Copy invite link/.test(t ?? '') && /Done/.test(t ?? ''), t ?? '')
  check('new group: "Anyone with this link can join. Rotate the code to turn it off."', /Anyone with this link can join\. Rotate the code to turn it off\./.test(t ?? ''), t ?? '')
  check('new group: Share invite link when the browser can share, else Copy invite link', await page.evaluate(() => { const b = [...document.querySelectorAll('.lb-code-panel button')].map((x) => x.textContent); return typeof navigator.share === 'function' ? b.includes('Share invite link') : b.includes('Copy invite link') }))
  check('focus moves to the code panel heading', (await focusedId(page)) === 'lb-code-h')
  const create = fake.calls.find((c) => c.path === '/api/board/groups' && c.m === 'POST')
  check('create sends {name} with X-TCT', create?.body.name === 'Study Club' && create.tct === '1')
  await click(page, 'Copy code')
  await waitFor(page, () => document.querySelector('.lb-code-panel [role=status]')?.textContent.length > 0)
  check('copy gives feedback (copied, or "select the text above and copy it" when the clipboard is blocked)', /Copied|Select the text/.test(await page.$eval('.lb-code-panel [role=status]', (e) => e.textContent)))
  // With a working clipboard: the link is what lands on it, and "Copied" is visible (not only announced).
  await page.evaluate(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__copied = t } }, configurable: true }) })
  await click(page, 'Copy invite link')
  await waitFor(page, () => !!window.__copied)
  check('Copy invite link puts the link on the clipboard and shows a visible "Copied"', (await page.evaluate(() => window.__copied)) === link('KMNPQRST') && /Copied the invite link/.test(await page.$eval('.lb-copied', (e) => e.textContent).catch(() => '')))
  check('the link and code fields are selectable text (readonly inputs, not hidden)', await page.$$eval('.lb-code-panel input[readonly]', (is) => is.length === 2 && is.every((i) => i.getBoundingClientRect().height >= 43.5)))
  await snap(page, 'code-light-390')
  await click(page, 'Done')
  await waitText(page, /Study Club/)
  check('Done closes the panel; the code and link are gone from the page', !/KMNP QRST|KMNPQRST/.test((await lbText(page)) ?? '') && !(await page.$('.lb-code-panel')))
  await page.reload({ waitUntil: 'networkidle0' })
  await waitFor(page, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
  await tab(page, 'Friends')
  await page.waitForSelector('section.lb table.lb-table, section.lb .lb-empty', { timeout: 6000 })
  check('after a reload the code is not shown anywhere', !(await page.evaluate(() => /KMNP|QRST/.test(document.body.innerText + JSON.stringify(Object.entries(localStorage))))))
  check('two groups: a group switcher appears', (await page.$$eval('.lb-select select option', (o) => o.map((x) => x.textContent))).some((x) => /Study Club/.test(x)))

  // owner tools in Study Club
  const clubId = fake.groups.find((g) => g.name === 'Study Club').id
  await page.select('.lb > .lb-select select', clubId)
  await waitText(page, /Study Club/)
  await click(page, 'Settings')
  await waitText(page, /Admin tools/)
  t = await lbText(page)
  check('admin tools: group size shown', /3 of 60 places used/.test(t ?? ''), t ?? '')
  await click(page, 'Show members')
  await waitText(page, /Odd Fox/)
  t = await lbText(page)
  check('members list: roles and a "Reported" tag, no emails', /Reported/.test(t ?? '') && /Owner/.test(t ?? '') && !/@/.test(t ?? ''))
  await click(page, 'Report cleared for Odd Fox')
  await waitFor(page, () => !/Reported/.test(document.querySelector('.lb-owner').innerText))
  check('"Report cleared" calls clear-report and the tag goes', fake.calls.some((c) => c.path.endsWith('/clear-report') && c.m === 'POST'))
  await click(page, 'Remove Odd Fox')
  await click(page, 'Remove', '.lb-confirm button')
  await waitFor(page, () => !/Odd Fox/.test(document.querySelector('.lb-owner').innerText))
  check('Remove asks first, then DELETEs the member', fake.calls.some((c) => c.m === 'DELETE' && c.path === `/api/board/groups/${clubId}/members/${key(clubId, 'Odd')}`))
  await page.evaluate(() => { window.__shared = null; navigator.share = async (d) => { window.__shared = d } }) // a browser that can share
  await click(page, 'Rotate code')
  await click(page, 'Make a new code')
  await page.waitForSelector('.lb-code-panel', { timeout: 6000 })
  check('rotate code: the new code and link are shown', (await page.$eval('.lb-code-shown', (i) => i.value)) === 'WXYZ 6789' && (await page.$eval('.lb-link', (i) => i.value)) === link('WXYZ6789') && /New code for Study Club/.test((await lbText(page)) ?? ''))
  await click(page, 'Share invite link')
  await waitFor(page, () => !!window.__shared)
  const shared = await page.evaluate(() => window.__shared)
  check('Share invite link calls navigator.share with a short message and the link', shared.url === link('WXYZ6789') && /Join my group on TC Trainer/.test(shared.text) && !shared.text.includes('WXYZ'), JSON.stringify(shared))
  await click(page, 'Done')
  await waitText(page, /Study Club/)
  check('after rotating, the new code is not left on the screen', !/WXYZ/.test((await lbText(page)) ?? ''))

  // the admin can get the link again later (the server keeps the code encrypted); old groups need one rotation
  await click(page, 'Settings')
  await waitText(page, /Admin tools/)
  await click(page, 'Share invite link', '.lb-owner button')
  await page.waitForSelector('.lb-code-panel', { timeout: 6000 })
  check('Admin tools: "Share invite link" shows the current link again, from the admin-only endpoint', (await page.$eval('.lb-link', (i) => i.value)) === link('WXYZ6789') && /Invite link for Study Club/.test((await lbText(page)) ?? '') && fake.calls.some((c) => c.m === 'GET' && c.path === `/api/board/groups/${clubId}/invite`))
  await click(page, 'Done')
  await click(page, 'Settings')
  await waitText(page, /Admin tools/)
  fake.groups.find((g) => g.id === clubId).noEnc = true // as a group made before invite links existed
  await click(page, 'Share invite link', '.lb-owner button')
  await waitText(page, /Rotate the code once to get a link you can share/)
  check('group without a stored copy: calm "rotate once" message, no panel', !(await page.$('.lb-code-panel')))
  await click(page, 'Back to board')
  await page.waitForSelector('table.lb-table, .lb-empty', { timeout: 6000 })

  // leave
  await click(page, 'Settings')
  await waitText(page, /Friends settings/)
  await click(page, 'Leave Study Club')
  check('leave asks first and says progress is not affected', /Leave Study Club\? You can join again with a code\. Your progress is not affected\./.test((await lbText(page)) ?? ''))
  await click(page, 'Leave group', '.lb-confirm button')
  await waitText(page, /You left Study Club/)
  check('leave POSTs /leave and the group is gone', !fake.groups.some((g) => g.name === 'Study Club') && fake.calls.some((c) => c.path === `/api/board/groups/${clubId}/leave`))

  // ---- offline: the cached board with "Last updated" ------------------------------------------------------------
  await click(page, 'Back to board').catch(() => {})
  await page.waitForSelector('table.lb-table', { timeout: 6000 })
  fake.offline = true
  await page.evaluate(() => { const o = Date.now; Date.now = () => o() + 3 * 3600_000 + 5000 })
  await click(page, 'Refresh')
  await waitText(page, /Offline/)
  t = await lbText(page)
  check('offline: the cached board stays and says "Last updated 3 hours ago"', /Offline\. Showing the last board saved on this device\./.test(t ?? '') && /Last updated 3 hours ago/.test(t ?? '') && !!(await page.$('table.lb-table')), t ?? '')
  check('offline: no demotion or error wall, just a calm note', !/error|failed|overtaken/i.test(t ?? ''))
  await snap(page, 'offline-light-390')
  fake.offline = false

  // ---- delete my leaderboard data -------------------------------------------------------------------------------
  await click(page, 'Settings')
  await waitText(page, /Friends settings/)
  await click(page, 'Delete my leaderboard data')
  t = await lbText(page)
  check('delete: explains scope and that progress and sync are unaffected, safe button focused', /Your progress and sync are not affected\./.test(t ?? '') && (await page.evaluate(() => document.activeElement?.textContent === 'Cancel')), t ?? '')
  await click(page, 'Cancel')
  check('cancel deletes nothing', !fake.calls.some((c) => c.m === 'DELETE' && c.path === '/api/board/me'))
  await snap(page, 'delete-light-390')
  await click(page, 'Delete my leaderboard data')
  await click(page, 'Delete my leaderboard data', '.lb-confirm button')
  await waitText(page, /Compare your weekly practice with a small group/)
  check('delete: DELETE /api/board/me with X-TCT, back to the first-visit screen, cache emptied', fake.calls.some((c) => c.m === 'DELETE' && c.path === '/api/board/me' && c.tct === '1') && fake.groups.length === 0 && (await page.evaluate(() => !(localStorage.getItem('tctrainer.board') ?? '').includes('Class 3B'))))
  check('aria-live status region exists on the screen', !!(await page.$('section.lb [role=status][aria-live=polite]')))
  await page.close()

  // ---- layout and screenshots: 390 and 320, light and dark -------------------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext()
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      await open(p, { customNames: true })
      await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
      const boxes = await p.$$eval('nav.tabs button', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return { l: r.left, r: r.right, h: r.height, sw: b.scrollWidth, cw: b.clientWidth } }))
      check(`tab bar: 4 tabs, 44px, no overlap or clipping (${w}px, ${scheme})`, boxes.length === 4 && boxes.every((b, i) => b.h >= 43.5 && b.sw <= b.cw + 1 && (i === 0 || b.l >= boxes[i - 1].r - 0.5)) && boxes[3].r <= w, JSON.stringify(boxes))
      await tab(p, 'Friends')
      await p.waitForSelector('section.lb #lb-step-h')
      check(`no horizontal overflow, intro (${w}px, ${scheme})`, await noOverflow(p))
      check(`intro with custom names allowed shows the nickname field (${w}px, ${scheme})`, !!(await p.$('.lb-profile input:not([type=radio])')))
      if (!(w === 390 && scheme === 'light')) await snap(p, `intro-${scheme}-${w}`)
      await click(p, 'Turn on and join a group')
      await waitText(p, /Find your group/)
      check(`no horizontal overflow, join or create (${w}px, ${scheme})`, await noOverflow(p))
      await p.type('.lb-code', 'abcd2345')
      await click(p, 'Join group')
      await p.waitForSelector('table.lb-table')
      check(`no horizontal overflow, board (${w}px, ${scheme})`, await noOverflow(p))
      check(`board table fits its box without clipping (${w}px, ${scheme})`, await p.evaluate(() => { const w = document.querySelector('.lb-table-wrap'); return w.scrollWidth <= w.clientWidth + 1 }))
      check(`every control on the board is at least 44px (${w}px, ${scheme})`, await p.$$eval('.lb button, .lb select, .lb input:not([type=radio]):not([type=checkbox])', (els) => els.filter((e) => e.offsetParent).every((e) => e.getBoundingClientRect().height >= 43.5)))
      await snap(p, `board-${scheme}-${w}`)
      await click(p, 'Settings')
      await waitText(p, /Friends settings/)
      check(`no horizontal overflow, settings (${w}px, ${scheme})`, await noOverflow(p))
      await snap(p, `settings-${scheme}-${w}`)
      await p.close()
      await lctx.close()
    }
  }

  // ---- roles: plain user, admin, owner ----------------------------------------------------------------------------
  for (const w of [390, 320]) {
    // plain user: can join by code, cannot create
    {
      const rctx = await env.browser.createBrowserContext()
      const p = await newPage(rctx, { tag: TAG, width: w })
      const f = await open(p, { role: 'user' })
      await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
      await tab(p, 'Friends')
      await p.waitForSelector('section.lb #lb-step-h')
      await click(p, 'Turn on and join a group')
      await waitText(p, /Find your group/)
      t = await lbText(p)
      check(`plain user (${w}px): "Join with a code" is offered, "Create a group" is not`, /Join with a code/.test(t ?? '') && !/Create a group/.test(t ?? '') && !(await p.$('#lb-create-help')), t ?? '')
      check(`plain user (${w}px): calm copy tells them to ask for a code`, /Ask your teacher or group admin for a code/.test(t ?? ''))
      check(`plain user (${w}px): no horizontal overflow`, await noOverflow(p))
      await p.type('.lb-code', 'abcd2345')
      await click(p, 'Join group')
      await p.waitForSelector('table.lb-table')
      await click(p, 'Settings')
      await waitText(p, /Friends settings/)
      t = await lbText(p)
      check(`plain user (${w}px): settings offer "Join another group", never "create"`, /Join another group/.test(t ?? '') && !/create/i.test(t ?? ''))
      check(`plain user (${w}px): no Admin tools in settings`, !/Admin tools/.test(t ?? ''))
      check(`plain user: nothing was sent to create a group`, !f.calls.some((c) => c.path === '/api/board/groups' && c.m === 'POST'))
      await tab(p, 'Settings')
      await p.waitForSelector('section.account')
      check(`plain user (${w}px): no Admins section in Account`, !(await p.$('.acct-admins')))
      await p.close(); await rctx.close()
    }
    // admin: create offered; still no Admins section
    {
      const rctx = await env.browser.createBrowserContext()
      const p = await newPage(rctx, { tag: TAG, width: w })
      const f = await open(p, { role: 'admin' })
      await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
      await tab(p, 'Friends')
      await p.waitForSelector('section.lb #lb-step-h')
      await click(p, 'Turn on and join a group')
      await waitText(p, /Find your group/)
      t = await lbText(p)
      check(`admin (${w}px): both Join with a code and Create a group are offered`, /Join with a code/.test(t ?? '') && /Create a group/.test(t ?? ''))
      await tab(p, 'Settings')
      await p.waitForSelector('section.account')
      check(`admin (${w}px): no Admins section (owner only)`, !(await p.$('.acct-admins')) && !f.calls.some((c) => c.path === '/api/admin/admins'))
      await p.close(); await rctx.close()
    }
    // owner: Admins section to invite and remove
    {
      const rctx = await env.browser.createBrowserContext()
      const p = await newPage(rctx, { tag: TAG, width: w })
      const f = await open(p, { role: 'super' })
      await tab(p, 'Settings')
      await p.waitForSelector('.acct-admins')
      await waitText(p, /teacher@example\.com/, '.acct-admins')
      check(`owner (${w}px): Admins section lists the current admins`, /teacher@example\.com/.test(await p.$eval('.acct-admins', (e) => e.innerText)))
      check(`owner (${w}px): Make admin is disabled until a valid email is typed`, await p.$eval('.acct-admins button[type=submit]', (b) => b.disabled))
      await p.type('.acct-admins input[type=email]', 'New.Person@Example.com')
      await click(p, 'Make admin', '.acct-admins button')
      await waitText(p, /new\.person@example\.com is invited/, '.account')
      const post = f.calls.find((c) => c.path === '/api/admin/admins' && c.m === 'POST')
      check(`owner (${w}px): POST sends the email with X-TCT and the list shows "Invited, not signed in yet"`, post?.tct === '1' && post.body.email === 'New.Person@Example.com' && /Invited, not signed in yet/.test(await p.$eval('.acct-admins', (e) => e.innerText)))
      check(`owner (${w}px): Admins section fits (no overflow, 44px controls)`, (await noOverflow(p)) && (await p.$$eval('.acct-admins button, .acct-admins input', (els) => els.filter((e) => e.offsetParent).every((e) => e.getBoundingClientRect().height >= 43.5))))
      await snap(p, `admins-light-${w}`)
      await click(p, 'Remove admin new.person@example.com', '.acct-admins button')
      await click(p, 'Remove', '.acct-admins .danger')
      await waitText(p, /new\.person@example\.com is no longer an admin/, '.account')
      check(`owner (${w}px): remove sends DELETE and the row disappears`, f.calls.some((c) => c.path === '/api/admin/admins' && c.m === 'DELETE' && c.tct === '1') && !/new\.person/.test(await p.$eval('.acct-admins', (e) => e.innerText)))
      // the owner finds every group on the Friends tab, even before opting in and without being a member
      await tab(p, 'Friends')
      await p.waitForSelector('section.lb .lb-manage')
      await waitText(p, /Class 9Z/, '.lb-manage')
      t = await lbText(p)
      check(`owner (${w}px): Friends offers joining with a code and lists all groups with member counts`, /Join with a code/.test(t ?? '') && /All groups \(owner\)/.test(t ?? '') && /Class 9Z\s*7 members/.test(t ?? ''), t ?? '')
      check(`owner (${w}px): the Create a group form is on the Friends tab`, /Create a group/.test(t ?? ''))
      await click(p, 'Manage', '.lb-manage button')
      await p.waitForSelector('.lb-manage .lb-owner')
      check(`owner (${w}px): Manage opens Show members and Rotate code for a group they are not in`, /Show members/.test(await p.$eval('.lb-manage .lb-owner', (e) => e.innerText)) && /Rotate code/.test(await p.$eval('.lb-manage .lb-owner', (e) => e.innerText)))
      check(`owner (${w}px): Friends admin tools fit`, await noOverflow(p))
      await p.close(); await rctx.close()
    }
    // plain user never asks for the admin list
    {
      const rctx = await env.browser.createBrowserContext()
      const p = await newPage(rctx, { tag: TAG, width: w })
      const f = await open(p, { role: 'user' })
      await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
      await tab(p, 'Friends')
      await p.waitForSelector('section.lb #lb-step-h')
      t = await lbText(p)
      check(`plain user (${w}px): Friends offers "Join with a code" straight away and no admin tools`, /Join with a code/.test(t ?? '') && !(await p.$('.lb-manage')) && !f.calls.some((c) => c.path === '/api/admin/groups'), t ?? '')
      await p.close(); await rctx.close()
    }
  }
  // admin gets a calm 403 message if the server refuses a create
  {
    const rctx = await env.browser.createBrowserContext()
    const p = await newPage(rctx, { tag: TAG })
    const f = await open(p, { role: 'admin' })
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
    await tab(p, 'Friends')
    await p.waitForSelector('section.lb #lb-step-h')
    await click(p, 'Turn on and join a group')
    await waitText(p, /Find your group/)
    f.role = 'user' // demoted behind the client's back
    await p.type('.lb-form input:not(.lb-code):not([type=checkbox])', 'Club Z')
    await click(p, 'Create group')
    await waitText(p, /Only group admins can create groups/)
    check('create refused with 403: plain, calm explanation shown', (await p.$('.lb [role=alert]')) !== null)
    await p.close(); await rctx.close()
  }

  // Chrome logs every 4xx response as a console error; the expected 400/401/404/429 answers of the fake are not app errors.
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: (the server responded with a status of 4(00|01|03|04|29)|net::ERR_INTERNET_DISCONNECTED)/.test(errors[i])) errors.splice(i, 1)
    else if (errors[i].startsWith(TAG) && /requestfailed: .*\/api\/.*(INTERNET_DISCONNECTED|internetdisconnected)/i.test(errors[i])) errors.splice(i, 1)
  }
  await ctx.close()
}

// ---------------------------------------------------------------------------------------------------------------------
// Weekly focus: the learner's card and Focus ranking, the admin's tool, a disabled group, a plain user, layout.
// ---------------------------------------------------------------------------------------------------------------------

/** Signs the fake learner in, joins the class by code and waits for the board. */
async function joinClass(p) {
  await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
  await tab(p, 'Friends')
  await p.waitForSelector('section.lb #lb-step-h')
  await click(p, 'Turn on and join a group')
  await waitText(p, /Find your group/)
  await p.type('.lb-code', 'abcd2345')
  await click(p, 'Join group')
  await p.waitForSelector('table.lb-table', { timeout: 6000 })
}
const segLabels = (p) => p.$$eval('.lb-controls .lb-seg button', (bs) => bs.map((b) => b.textContent))
const focusRows = (p) => p.$$eval('table.lb-table tbody tr', (rs) => rs.filter((r) => r.querySelector('th[scope=row]')).map((r) => ({ rank: r.querySelector('td.lb-rank')?.textContent ?? null, name: r.querySelector('th[scope=row]').textContent, xp: r.querySelector('td.lb-main')?.textContent ?? null, cells: r.cells.length })))
const clickLesson = (p, n) => p.evaluate((n) => {
  const l = [...document.querySelectorAll('.lb-pick label')].find((e) => new RegExp(`^Lesson ${n}\\b`).test(e.textContent.trim()))
  if (!l) return false
  l.scrollIntoView({ block: 'center' }); l.querySelector('input').click(); return true
}, n)
const chipsText = (p) => p.$$eval('.lb-chips li > span', (s) => s.map((e) => e.textContent))

export async function boardFocus() {
  console.log('\n== Friends: weekly focus (learner card + ranking, admin tool, disabled group, layout) ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length
  const FOCUS = ['2-3', '2-4']
  const LOSS = /overtaken|demot|relegat|lost|losing|hurry|ends in|countdown|left to|streak|behind|falling|miss/i

  // ---- a group with no focus: nothing about focus anywhere ----------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user' })
    await joinClass(p)
    const t = (await lbText(p)) ?? ''
    check('no focus set: no card, no Focus button, no mention of focus', !(await p.$('.lb-focus')) && JSON.stringify(await segLabels(p)) === '["Weekly XP","Steady learners"]' && !/focus/i.test(t), t)
    check('no focus set: the page never asks for the focus board', !f.calls.some((c) => c.path === '/api/board' && c.query.view === 'focus'))
    await p.close()
  }

  // ---- the learner: card, practise button, Focus ranking ------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', focus: FOCUS })
    await joinClass(p)
    await waitText(p, /The Braised Fish Is Very Delicious/) // the chapter titles come from the lessons index
    const card = (await p.$eval('.lb-focus', (e) => e.innerText.replace(/\s+/g, ' ')))
    check("focus card: \"This week's focus\" with both chapters as Book · Lesson", /This week's focus/.test(card) && /Book 2 · Lesson 3/.test(card) && /Book 2 · Lesson 4/.test(card), card)
    check('focus card: says what counts, in plain words, and nothing pressuring', /Focus ranks the XP you earn this week in the focus chapters only/.test(card) && !LOSS.test(card), card)
    const practise = await p.$$eval('.lb-practise', (bs) => bs.map((b) => ({ t: b.textContent, h: b.getBoundingClientRect().height, label: b.getAttribute('aria-label') })))
    check('one "Practise this chapter" button per chapter, 44px tall, each named for its chapter', practise.length === 2 && practise.every((b) => b.t === 'Practise this chapter' && b.h >= 43.5) && /Book 2 lesson 3/.test(practise[0].label) && /Book 2 lesson 4/.test(practise[1].label), JSON.stringify(practise))
    check('the ranking control now has a third segment, Focus', JSON.stringify(await segLabels(p)) === '["Weekly XP","Steady learners","Focus"]', JSON.stringify(await segLabels(p)))
    check('no edit controls for a plain user (no Weekly focus tool on the board)', !(await p.$('.lb-focus-admin')) && !f.calls.some((c) => /\/focus$/.test(c.path)))
    await snap(p, 'focus-card-light-390')

    await click(p, 'Focus', '.lb-seg button')
    await waitFor(p, () => document.querySelector('.lb-table caption')?.textContent.startsWith('Focus XP'))
    const req = f.calls.filter((c) => c.path === '/api/board' && c.query.view === 'focus')
    check('Focus requests view=focus for the group (no week for "this week")', req.length >= 1 && req[0].query.group === 'grp-class3b-001' && req[0].query.week === undefined, JSON.stringify(req[0]?.query))
    const heads = await p.$$eval('table.lb-table thead th', (hs) => hs.map((h) => h.textContent))
    check('focus table: Rank, Learner and XP only (no Days column)', !heads.includes('Days') && heads.includes('XP') && heads.includes('Learner'), JSON.stringify(heads))
    const rows = await focusRows(p)
    check('focus ranking: ties share a rank (1, 1, 3, 4, 4, ...), and You are at 7 with 25 XP', JSON.stringify(rows.map((r) => r.rank)) === '["1","1","3","4","4","6","7","8","9","9"]' && /\(You\)/.test(rows[6].name) && rows[6].xp === '25', JSON.stringify(rows.map((r) => [r.rank, r.name, r.xp])))
    check('focus ranking: rows show focus XP (90, 90, 60 ...), not the weekly XP', rows[0].xp === '90' && rows[2].xp === '60' && rows.every((r) => r.cells === 4), JSON.stringify(rows.slice(0, 3)))
    const t = (await lbText(p)) ?? ''
    check('focus view: "This week you have earned 25 XP in the focus chapters." and your position', /This week you have earned 25 XP in the focus chapters\./.test(t) && /You are number 7 of 15 in the group\./.test(t), t)
    check('focus view: no loss, streak or pressure wording anywhere on the screen', !LOSS.test(t), t)
    check('focus view: the Focus segment is the pressed one', await p.$eval('.lb-seg button[aria-pressed=true]', (b) => b.textContent === 'Focus'))
    await snap(p, 'focus-board-light-390')

    await p.select('.lb-controls select', await p.$eval('.lb-controls select option:nth-child(2)', (o) => o.value))
    await waitText(p, /Last week you earned 10 XP in the focus chapters\./)
    const lw = f.calls.filter((c) => c.path === '/api/board' && c.query.view === 'focus' && c.query.week).pop()
    check('last week + Focus: asks for the previous Monday with view=focus', /^\d{4}-\d\d-\d\d$/.test(lw?.query.week ?? ''), JSON.stringify(lw?.query))
    await p.select('.lb-controls select', '')
    await waitText(p, /This week you have earned 25 XP in the focus chapters\./)

    // Hide my rank: only my own row on the focus board, no rank column
    await click(p, 'Settings')
    await waitText(p, /Friends settings/)
    check('a plain user has no Weekly focus tool in settings', !(await p.$('.lb-focus-admin')) && !/Weekly focus/.test((await lbText(p)) ?? ''))
    await p.evaluate(() => [...document.querySelectorAll('.lb-check')].find((l) => /Hide my rank/.test(l.textContent)).querySelector('input').click())
    await waitText(p, /Your rank is hidden/)
    await click(p, 'Back to board')
    await waitFor(p, () => document.querySelectorAll('table.lb-table tbody tr th[scope=row]').length === 1)
    check('focus view with a hidden rank: only my own row, no rank column, nobody to compare with', !(await p.$('td.lb-rank')) && /\(You\)/.test(await p.$eval('table.lb-table tbody th[scope=row]', (e) => e.textContent)) && (await p.$eval('.lb-seg button[aria-pressed=true]', (b) => b.textContent)) === 'Focus')
    await click(p, 'Settings')
    await waitText(p, /Friends settings/)
    await p.evaluate(() => [...document.querySelectorAll('.lb-check')].find((l) => /Hide my rank/.test(l.textContent)).querySelector('input').click())
    await waitText(p, /Your rank is shown/)
    await click(p, 'Back to board')
    await waitFor(p, () => document.querySelector('td.lb-rank'))

    // the admin switches the focus off: the card and the segment go quietly and the learner is back on Weekly XP
    f.groups[0].focus = { enabled: false, lessons: [] }
    await p.evaluate(() => { const o = Date.now; Date.now = () => o() + 61_000 })
    await click(p, 'Refresh')
    await waitFor(p, () => !document.querySelector('.lb-focus') && document.querySelectorAll('.lb-controls .lb-seg button').length === 2)
    await waitFor(p, () => document.querySelector('.lb-seg button[aria-pressed=true]')?.textContent === 'Weekly XP')
    const after = (await lbText(p)) ?? ''
    check('focus switched off: card and Focus button disappear, the board returns to Weekly XP, no error', !/Practise this chapter/.test(after) && !(await p.$('.lb [role=alert]')), after)
    f.groups[0].focus = { enabled: true, lessons: FOCUS }

    // practise a chapter: the same guided-lesson launcher as the Study tab
    await p.evaluate(() => { const o = Date.now; Date.now = () => o() + 61_000 })
    await click(p, 'Refresh')
    await waitFor(p, () => document.querySelector('.lb-practise'))
    await click(p, 'Practise this chapter: Book 2 lesson 3')
    await p.waitForSelector('.guided-app', { timeout: 10000 })
    check('"Practise this chapter" opens that guided lesson', await p.evaluate(() => !!document.querySelector('.guided-app')))
    await p.close()
  }

  // ---- the admin's tool ----------------------------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin', ownClass: true })
    await joinClass(p)
    check('admin, no focus yet: the board shows no card and no Focus button', !(await p.$('.lb-focus')) && JSON.stringify(await segLabels(p)) === '["Weekly XP","Steady learners"]')
    await click(p, 'Settings')
    await waitText(p, /Admin tools/)
    await p.waitForSelector('.lb-focus-admin .lb-check')
    check('admin tools: a "Weekly focus" section that starts switched off, Save disabled', /Weekly focus/.test(await p.$eval('.lb-focus-admin', (e) => e.innerText)) && !(await p.$eval('.lb-focus-admin .lb-check input', (i) => i.checked)) && (await p.$eval('.lb-focus-admin .buttons .primary', (b) => b.disabled)))
    check('admin tools: nothing is sent until Save (only a GET of the current setting)', f.calls.filter((c) => /\/focus$/.test(c.path)).every((c) => c.m === 'GET'))
    await p.evaluate(() => document.querySelector('.lb-focus-admin > .lb-check input').click())
    await p.waitForSelector('.lb-pick')
    check('switching on asks for at least one chapter and keeps Save disabled', /Pick at least one chapter/.test(await p.$eval('.lb-focus-admin', (e) => e.innerText)) && (await p.$eval('.lb-focus-admin .buttons .primary', (b) => b.disabled)))
    await p.select('.lb-focus-admin .lb-select select', '2')
    check('book picker lists the lessons of the book with their titles', (await p.$$eval('.lb-pick li', (l) => l.length)) === 10 && /Braised Fish/.test(await p.$eval('.lb-pick', (e) => e.innerText)))
    check('a clickable lesson row is at least 44px tall', await p.$$eval('.lb-pick .lb-check', (ls) => ls.every((l) => l.getBoundingClientRect().height >= 43.5)))
    await clickLesson(p, 3); await clickLesson(p, 4)
    check('chosen chapters show as chips: Book 2 · Lesson 3 and Lesson 4', JSON.stringify(await chipsText(p)) === JSON.stringify(['Book 2 · Lesson 3', 'Book 2 · Lesson 4']), JSON.stringify(await chipsText(p)))
    check('chip remove buttons are 44px and named', await p.$$eval('.lb-chip-x', (bs) => bs.length === 2 && bs.every((b) => { const r = b.getBoundingClientRect(); return r.width >= 43.5 && r.height >= 43.5 && /^Remove Book 2 lesson [34]$/.test(b.getAttribute('aria-label')) })))
    await snap(p, 'focus-admin-light-390')
    await click(p, 'Save focus')
    await waitText(p, /Focus saved\. Class 3B will see these 2 chapters this week\./)
    const put = f.calls.find((c) => /\/focus$/.test(c.path) && c.m === 'PUT')
    check('Save sends PUT {enabled, lessons, from:"now"} with X-TCT', put?.tct === '1' && put.body.enabled === true && JSON.stringify(put.body.lessons) === JSON.stringify(FOCUS) && put.body.from === 'now', JSON.stringify(put))
    check('the confirmation is calm and the live region carries it', /Focus saved/.test(await p.$eval('.lb-notice[role=status]', (e) => e.textContent)) && !LOSS.test(await p.$eval('.lb-notice', (e) => e.textContent)))
    check('Save is disabled again once nothing differs from what is saved', await p.$eval('.lb-focus-admin .buttons .primary', (b) => b.disabled))

    // the limit: at most five chapters
    await p.select('.lb-focus-admin .lb-select select', '1')
    await clickLesson(p, 1); await clickLesson(p, 2); await clickLesson(p, 3)
    check('five chapters chosen', (await chipsText(p)).length === 5, JSON.stringify(await chipsText(p)))
    await clickLesson(p, 4)
    await waitText(p, /That is the most you can pick \(5\)/)
    check('a sixth chapter is refused with a calm message and nothing changes', (await chipsText(p)).length === 5 && !(await p.$eval('.lb-pick li:nth-child(4) input', (i) => i.checked)))
    await snap(p, 'focus-admin-limit-light-390')
    // go back to the saved two
    for (const n of [1, 2, 3]) await clickLesson(p, n)
    check('removing chapters frees places again', JSON.stringify(await chipsText(p)) === JSON.stringify(['Book 2 · Lesson 3', 'Book 2 · Lesson 4']))

    // the board now shows the card and the Focus segment
    await click(p, 'Back to board')
    await waitFor(p, () => document.querySelector('.lb-focus'))
    check('after saving, the group sees the card and the Focus segment', JSON.stringify(await segLabels(p)) === '["Weekly XP","Steady learners","Focus"]' && /Book 2 · Lesson 3/.test(await p.$eval('.lb-focus', (e) => e.innerText)))

    // from next week, switched off: this week stays as it is
    await click(p, 'Settings')
    await waitText(p, /Admin tools/)
    await p.waitForSelector('.lb-focus-admin .lb-check')
    await p.evaluate(() => document.querySelector('.lb-focus-admin > .lb-check input').click())
    await p.evaluate(() => [...document.querySelectorAll('.lb-seg-opt')].find((l) => /Next week/.test(l.textContent)).querySelector('input').click())
    await click(p, 'Save focus')
    await waitText(p, /Weekly focus is off for Class 3B/)
    const put2 = f.calls.filter((c) => /\/focus$/.test(c.path) && c.m === 'PUT').pop()
    check('"Next week" + off sends from:"next" and enabled:false (the list is kept)', put2.body.from === 'next' && put2.body.enabled === false && JSON.stringify(put2.body.lessons) === JSON.stringify(FOCUS), JSON.stringify(put2.body))
    await waitText(p, /Saved: the focus switches off on \d+ \w+\./)
    await click(p, 'Back to board')
    await waitFor(p, () => document.querySelector('.lb-focus'))
    check('a change saved for next week leaves this week\'s card in place', !!(await p.$('.lb-focus')))

    await p.close()
  }
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin', ownClass: true, focus: FOCUS })
    await joinClass(p)
    await click(p, 'Settings')
    await waitText(p, /Admin tools/)
    await p.waitForSelector('.lb-focus-admin .lb-pick')
    check('an existing focus is loaded into the tool: switched on with its chapters', (await chipsText(p)).length === 2)
    f.role = 'user' // demoted behind the client's back
    await p.evaluate(() => [...document.querySelectorAll('.lb-chip-x')][1].click())
    await click(p, 'Save focus')
    await waitText(p, /You can't change the focus of this group\./)
    check('403 on Save: one calm sentence, nothing saved', (await p.$('.lb-focus-admin [role=alert]')) !== null && JSON.stringify(f.groups[0].focus.lessons) === JSON.stringify(FOCUS))
    // and the raw endpoint answers a plain user with 403
    const status = await p.evaluate(async () => (await fetch('/api/board/groups/grp-class3b-001/focus', { method: 'PUT', headers: { 'X-TCT': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true, lessons: ['1-1'], from: 'now' }) })).status)
    check('a plain user PUT to /focus is refused with 403', status === 403, String(status))
    await p.close()
  }

  // ---- layout: 390 and 320, light and dark ----------------------------------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext()
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      await open(p, { role: 'user', focus: ['1-1', '1-2', '2-3', '2-4', '5-10'] })
      await joinClass(p)
      await waitText(p, /Book 5 · Lesson 10/)
      check(`focus card: no horizontal overflow, five chapters (${w}px, ${scheme})`, await noOverflow(p))
      check(`focus card: every button and select is at least 44px (${w}px, ${scheme})`, await p.$$eval('.lb button, .lb select', (els) => els.filter((e) => e.offsetParent).every((e) => e.getBoundingClientRect().height >= 43.5)))
      check(`focus card fits inside the page width (${w}px, ${scheme})`, await p.$eval('.lb-focus', (e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 0.5 && e.scrollWidth <= e.clientWidth + 1 }))
      check(`ranking segments fit on one row without clipping (${w}px, ${scheme})`, await p.$$eval('.lb-controls .lb-seg button', (bs) => bs.length === 3 && bs.every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= window.innerWidth)))
      await snap(p, `focus-card-${scheme}-${w}`)
      await click(p, 'Focus', '.lb-seg button')
      await waitFor(p, () => document.querySelector('.lb-table caption')?.textContent.startsWith('Focus XP'))
      check(`focus board: no horizontal overflow and the table fits its box (${w}px, ${scheme})`, (await noOverflow(p)) && (await p.evaluate(() => { const e = document.querySelector('.lb-table-wrap'); return e.scrollWidth <= e.clientWidth + 1 })))
      await snap(p, `focus-board-${scheme}-${w}`)
      await p.close(); await lctx.close()

      const actx = await env.browser.createBrowserContext()
      const a = await newPage(actx, { tag: TAG, width: w, scheme })
      await open(a, { role: 'admin', ownClass: true })
      await joinClass(a)
      await click(a, 'Settings')
      await waitText(a, /Admin tools/)
      await a.waitForSelector('.lb-focus-admin .lb-check')
      await a.evaluate(() => document.querySelector('.lb-focus-admin > .lb-check input').click())
      await a.waitForSelector('.lb-pick')
      await a.select('.lb-focus-admin .lb-select select', '2')
      for (const n of [1, 2, 3, 4, 5]) await clickLesson(a, n)
      check(`admin tool: no horizontal overflow with five chips (${w}px, ${scheme})`, await noOverflow(a))
      check(`admin tool: every control is at least 44px (${w}px, ${scheme})`, await a.$$eval('.lb-focus-admin button, .lb-focus-admin select, .lb-focus-admin .lb-check, .lb-focus-admin .lb-seg-opt', (els) => els.filter((e) => e.offsetParent).every((e) => { const r = e.getBoundingClientRect(); return r.height >= 43.5 && (!e.matches('.lb-chip-x') || r.width >= 43.5) })))
      check(`admin tool: chips wrap inside the card (${w}px, ${scheme})`, await a.$eval('.lb-chips', (e) => e.scrollWidth <= e.clientWidth + 1 && e.getBoundingClientRect().right <= window.innerWidth))
      await snap(a, `focus-admin-${scheme}-${w}`)
      await a.close(); await actx.close()
    }
  }

  // Chrome logs every 4xx response as a console error; the expected 400/403 answers of the fake are not app errors.
  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 4(00|01|03|04|29)/.test(errors[i])) errors.splice(i, 1)
  }
  await ctx.close()
}

/** Joining shows the learner by default; a member from before that rule sees a one-time "show me" card. */
export async function boardVisibility() {
  console.log('\n== Friends: visible by default, "Show me" choice before joining, one-time card for hidden members ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length
  const goFriends = async (p) => {
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
    await tab(p, 'Friends')
    await p.waitForSelector('section.lb #lb-step-h')
  }

  // ---- untick "Show me": the join is sent with visible:false and the learner stays hidden, without a nag card --------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user' })
    await goFriends(p)
    await click(p, 'Turn on and join a group')
    await waitText(p, /Find your group/)
    await p.type('.lb-code', 'abcd2345')
    await p.click('.lb-showme input')
    check('unticking works: the box is now unticked', !(await p.$eval('.lb-showme input', (i) => i.checked)))
    await click(p, 'Join group')
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    const join = f.calls.filter((c) => c.path === '/api/board/join').pop()
    check('unticked join sends visible:false and the learner is hidden', join.body.visible === false && f.profile.visible === false, JSON.stringify(join.body))
    const t = (await lbText(p)) ?? ''
    check('they chose to hide, so there is no "can\'t see you yet" card, and the header counts them out', !/can't see you/.test(t) && /15 members, 14 shown on the board/.test(t), t)
    await p.close()
  }

  // ---- existing hidden member: one-time card, Keep me hidden is remembered ---------------------------------------------
  {
    const p = await newPage(await env.browser.createBrowserContext(), { tag: TAG }) // its own storage: the "answered" flag is per device
    const f = await open(p, { role: 'user', hiddenMember: true })
    await goFriends(p)
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    check('hidden member of a group: the board lists the other members', (await p.$$eval('table.lb-table tbody th[scope=row]', (r) => r.length)) === 10 && !/\(You\)/.test((await lbText(p)) ?? ''))
    const t = (await lbText(p)) ?? ''
    check('hidden member: calm one-time card with both choices', /Other members can't see you on the board yet\./.test(t) && /Show me on the board/.test(t) && /Keep me hidden/.test(t) && !/stay hidden|keeps you hidden/i.test(t), t)
    await snap(p, 'hidden-card-light-390')
    await click(p, 'Keep me hidden')
    await wait(150)
    check('Keep me hidden: card gone, nothing is changed on the server', !(await p.$('.lb-banner')) && f.profile.visible === false && !f.calls.some((c) => c.path === '/api/board/profile'))
    await p.reload({ waitUntil: 'networkidle0' })
    await goFriends(p)
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    check('after a reload the card does not come back on this device', !(await p.$('.lb-banner')))
    await p.close()
  }

  // ---- existing hidden member: Show me is immediate -----------------------------------------------------------------
  {
    const p = await newPage(await env.browser.createBrowserContext(), { tag: TAG })
    const f = await open(p, { role: 'user', hiddenMember: true })
    await goFriends(p)
    await p.waitForSelector('.lb-banner', { timeout: 6000 })
    await click(p, 'Show me on the board')
    await waitFor(p, () => document.querySelector('table.lb-table td.lb-rank') && !document.querySelector('.lb-banner'))
    check('Show me on the board: the profile is visible at once and the board lists them with the others', f.profile.visible === true && (await p.$$eval('table.lb-table tbody th[scope=row]', (r) => r.length)) === 13 && /\(You\)/.test((await lbText(p)) ?? ''))
    await p.close()
  }

  // ---- layout: the join form tick box and the card at 320/390, light/dark ---------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext()
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      await open(p, { role: 'user' })
      await goFriends(p)
      await click(p, 'Turn on and join a group')
      await waitText(p, /Find your group/)
      await p.$eval('.lb-showme', (e) => e.scrollIntoView({ block: 'center' }))
      check(`join form with the Show me box: no overflow, box row 44px (${w}px, ${scheme})`, await noOverflow(p) && await p.$eval('.lb-showme label', (e) => e.getBoundingClientRect().height >= 43.5 && e.getBoundingClientRect().right <= window.innerWidth))
      await snap(p, `showme-join-${scheme}-${w}`)
      await lctx.close()
      const hctx = await env.browser.createBrowserContext()
      const h = await newPage(hctx, { tag: TAG, width: w, scheme })
      await open(h, { role: 'user', hiddenMember: true })
      await goFriends(h)
      await h.waitForSelector('.lb-banner', { timeout: 6000 })
      check(`one-time card: no overflow, buttons 44px and inside the viewport (${w}px, ${scheme})`, await noOverflow(h) && await h.$$eval('.lb-banner button', (bs) => bs.length === 2 && bs.every((b) => { const r = b.getBoundingClientRect(); return r.height >= 43.5 && r.left >= 0 && r.right <= window.innerWidth })))
      if (!(w === 390 && scheme === 'light')) await snap(h, `hidden-card-${scheme}-${w}`)
      await hctx.close()
    }
  }

  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 4(00|01|03|04|29)/.test(errors[i])) errors.splice(i, 1)
  }
  check('visibility suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
  await ctx.close()
}
