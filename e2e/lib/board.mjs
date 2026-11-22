// Friends (leaderboard) screen against a FAKE server: puppeteer request interception answers /api/*, so no Worker is needed.
// The fake keeps an in-memory model (profile, groups, members, reports, scores) that follows the real routes' contract:
// create group (code shown once), join with wrong/right code (members are always shown to their group, with rank), board with ties,
// steady view, report, group admin tools (member rows expand; make/remove admin; remove), leave, delete my data, offline cached board,
// flag off / signed out hide the tab, layout, screenshots.
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { ARTIFACTS, ROOT, check, env, errors, newPage, openSettings, wait } from './harness.mjs'
import { headingOutline } from './a11y.mjs'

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

/** Registered people for the Super admin tools: 4 with different board standings plus 57 more, so there are two pages of 50. */
function makeUsers() {
  const now = Date.now()
  const day = 86_400_000
  const g = (name, role, memberCount, standing) => ({ id: 'g-' + name.toLowerCase().replace(/\W+/g, '-'), name, role, memberCount, standing })
  const base = [
    { id: 'u-ana', email: 'ana.teacher@school.example', nickname: 'Ana Teacher', avatar: '🦉', created: now - 90 * day, lastActive: now - 1 * day, accountAgeDays: 90, role: 'admin', deviceCount: 2, groups: [g('Class 3B', 'owner', 15, 'listed')], boardStatus: 'listed', teacherRequest: { status: 'approved', created: now - 80 * day } },
    { id: 'u-ben', email: 'ben.learner@example.com', nickname: 'Ben Learner', avatar: '🐯', created: now - 30 * day, lastActive: now - 2 * day, accountAgeDays: 30, role: 'user', deviceCount: 1, groups: [g('Class 3B', 'member', 15, 'listed_no_score'), g('Study Club', 'member', 4, 'listed')], boardStatus: 'listed', teacherRequest: null },
    { id: 'u-cy', email: 'cy.flagged@example.com', nickname: 'Cy Flagged', avatar: '🐙', created: now - 20 * day, lastActive: now - 3 * day, accountAgeDays: 20, role: 'user', deviceCount: 3, groups: [g('Class 3B', 'member', 15, 'listed_flagged')], boardStatus: 'listed', teacherRequest: null },
    { id: 'u-di', email: 'di.solo@example.com', nickname: 'Di Solo', avatar: '🦊', created: now - 5 * day, lastActive: now - 200 * day, accountAgeDays: 5, role: 'user', deviceCount: 0, groups: [], boardStatus: 'no_group', teacherRequest: { status: 'pending', created: now - 4 * day } },
  ]
  const more = Array.from({ length: 57 }, (_, i) => {
    const n = String(i + 1).padStart(2, '0')
    return { id: 'u-more-' + n, email: 'learner' + n + '@example.com', nickname: 'Learner ' + n, avatar: '🐼', created: now - (40 + i) * day, lastActive: now - (10 + i) * day, accountAgeDays: 40 + i, role: 'user', deviceCount: 1, groups: [], boardStatus: 'no_group', teacherRequest: null }
  })
  return [...base, ...more]
}

/** One fake backend per page. `s` is its mutable state (read it in checks).
 *  focus: lesson ids the class group (joinable by code ABCD2345) has as its weekly lessons (focus); ownClass: the signed-in user owns that group;
 *  groupAdmin: they are a group admin of it (a plain user with a per-group role); joined: they are already a member of it;
 *  newGroupEmpty: a group they create has nobody in it but them (as on the real server).
 *  request: the signed-in user's own teacher-access request ('none' | 'pending' | 'declined' | 'approved'); requests: the pending requests the owner sees
 *  ({id,email,nickname,note,created}). s.teacherDown = true makes the teacher endpoints answer 503 (migration 0008 not applied). */
export function installFake(page, { leaderboard = true, signedIn = true, customNames = false, role = 'admin', focus = null, ownClass = false, groupAdmin = false, joined = false, rejectAvatar = null, newGroupEmpty = false, request = 'none', requests = [], invites = [] } = {}) {
  const s = {
    leaderboard, signedIn, customNames, role, admins: [{ email: 'teacher@example.com', signedUp: true, since: 1 }], offline: false, rateLimited: false, calls: [], codeSeen: new Set(),
    profile: { custom: null, avatar: '🦦', nick: 'Brave Otter' },
    me: { xp: 70, days: 2, lastXp: 55, lastDays: 4, fx: 25, lastFx: 10 },
    teacher: { status: request, note: request === 'none' ? '' : 'I teach Class 3B', created: 1_700_000_000_000 }, requests: requests.map((r) => ({ ...r })), decisions: [], teacherDown: false, requestRate: false, users: makeUsers(), usersFail: 0, membersFail: 0, membersDelay: 0,
    groups: [], // {id, name, code, members:[{key,nick,avatar,role,reported,xp,days,lastXp,lastDays,me}]}
    // One-time admin invites (worker/routes/adminInvites.ts). Pass the same array to two pages to share them (the owner makes a link, a learner opens it).
    invites,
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
      myRole: ownClass ? 'owner' : groupAdmin ? 'admin' : 'member',
    }
    return g
  }
  const classGroup = joinClass()
  if (joined) s.groups.push(classGroup)
  const meKey = (g) => key(g.id, 'me')
  // Stand-in for the server's validator + blocklist + staff-impersonation check.
  const nameOk = (v) => typeof v === 'string' && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]{1,19}$/u.test(v.normalize('NFKC').replace(/\s+/g, ' ').trim()) && !/fuck|admin|teacher/i.test(v)
  const nickOf = () => s.profile.custom ?? s.profile.nick
  // Group admins: the super admin manages everything; otherwise only an owner or group admin of THAT group (independent of the global role).
  const canManage = (g) => s.role === 'super' || g.myRole === 'owner' || g.myRole === 'admin'
  const memberFocus = (g) => (g.focus?.enabled ? { enabled: true, lessons: g.focus.lessons } : { enabled: false, lessons: [] })
  const groupJson = (g) => ({ id: g.id, name: g.name, role: g.myRole ?? 'member', memberCount: g.members.length + 1, canManage: canManage(g), focus: memberFocus(g) })
  // What GET/PUT /focus answer: admins see the saved list even while it is off, and a change saved for next week.
  const focusBody = (g) => ({
    week: mondayOf(Date.now()), canManage: canManage(g),
    focus: canManage(g) ? { ...(g.focus ?? { enabled: false, lessons: [] }), from: mondayOf(Date.now()) } : memberFocus(g),
    ...(canManage(g) && g.upcoming ? { upcoming: g.upcoming } : {}),
  })
  const profileJson = () => ({ nickname: nickOf(), defaultNickname: s.profile.nick, customNickname: s.profile.custom !== null, avatar: s.profile.avatar, customNamesAllowed: s.customNames })
  const board = (g, week, view) => {
    const cur = mondayOf(Date.now())
    const last = week !== cur
    if (view === 'focus' && !g.focus?.enabled) {
      return { group: { id: g.id, name: g.name, memberCount: g.members.length + 1, shownCount: 0 }, week, view, generatedAt: Date.now(), focus: { enabled: false, lessons: [] }, rows: [], me: { key: '', nickname: '', avatar: '', xp: 0 } }
    }
    const val = (m) => (view === 'focus' ? { xp: (last ? m.lastFx : m.fx) ?? 0, days: 0 } : { xp: last ? m.lastXp : m.xp, days: last ? m.lastDays : m.days })
    const entries = g.members.map((m) => ({ key: m.key, nickname: m.nick, avatar: m.avatar, ...val(m), isMe: false }))
    const mine = { key: meKey(g), nickname: nickOf(), avatar: s.profile.avatar, ...(view === 'focus' ? { xp: last ? s.me.lastFx : s.me.fx, days: 0 } : { xp: last ? s.me.lastXp : s.me.xp, days: last ? s.me.lastDays : s.me.days }), isMe: true }
    entries.push(mine) // every member is shown to the group
    const cmp = (a, b) => (view === 'steady' ? b.days - a.days || b.xp - a.xp : view === 'focus' ? b.xp - a.xp : b.xp - a.xp || b.days - a.days)
    entries.sort((a, b) => cmp(a, b) || (a.key < b.key ? -1 : 1))
    entries.forEach((e, i) => { e.rank = i > 0 && cmp(entries[i - 1], e) === 0 ? entries[i - 1].rank : i + 1 })
    const out = (e) => ({ rank: e.rank, key: e.key, nickname: e.nickname, avatar: e.avatar, xp: e.xp, ...(view === 'focus' ? {} : { activeDays: e.days }), isMe: e.isMe })
    const rows = entries.map(out) // every member is listed (no top 10)
    const meE = entries.find((e) => e.isMe)
    return {
      group: { id: g.id, name: g.name, memberCount: g.members.length + 1, shownCount: entries.length }, week, view, generatedAt: Date.now(), ...(view === 'focus' ? { focus: memberFocus(g) } : {}), rows,
      me: { key: mine.key, nickname: mine.nickname, avatar: mine.avatar, xp: mine.xp, ...(view === 'focus' ? {} : { activeDays: mine.days }), rank: meE.rank },
    }
  }

  /** Test hook: the owner decides on this user's request elsewhere. */
  s.decideMe = (what) => { s.teacher = { ...s.teacher, status: what }; s.requests = s.requests.filter((x) => x.id !== 'me-1'); if (what === 'approved') s.role = 'admin' }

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
    // Super admin tools (worker/routes/adminUsers.ts): super only, search, sort, 50 per page.
    if (p === '/api/admin/users' && m === 'GET') {
      if (!s.signedIn) return reply(req, 401, { error: 'unauthorized' })
      if (s.role !== 'super') return reply(req, 403, { error: 'forbidden', message: 'Only the owner can change who is an admin' })
      const q = (url.searchParams.get('query') ?? '').trim().toLowerCase()
      const sort = url.searchParams.get('sort') === 'active' ? 'active' : 'newest'
      const page = Math.max(1, Number(url.searchParams.get('page')) || 1)
      let all = s.users.filter((u) => !q || u.email.toLowerCase().includes(q) || u.nickname.toLowerCase().includes(q))
      all = [...all].sort((a, b) => (sort === 'active' ? b.lastActive - a.lastActive : b.created - a.created))
      if (s.usersFail > 0) { s.usersFail--; return reply(req, 500, { error: 'server_error' }) }
      return reply(req, 200, { users: all.slice((page - 1) * 50, page * 50), page, pageSize: 50, total: all.length, sort, query: q })
    }
    if (p === '/api/admin/groups') {
      if (!s.signedIn) return reply(req, 401, { error: 'unauthorized' })
      const mine = s.groups.filter((g) => canManage(g)).map((g) => ({ id: g.id, name: g.name, memberCount: g.members.length + 1, created: 1, mine: g.myRole === 'owner' }))
      if (s.role === 'user' && mine.length === 0) return reply(req, 403, { error: 'forbidden', message: 'Only group admins can manage groups' })
      // The owner also sees a group somebody else made and that they are not in.
      const others = s.role === 'super' ? [{ id: 'g-someone-else', name: 'Class 9Z', memberCount: 7, created: 0, mine: false }] : []
      return reply(req, 200, { role: s.role, groups: [...mine, ...others] })
    }
    // Teacher access requests (worker/routes/teacher.ts): the person asks, the owner approves or declines. Approving the signed-in person makes them an admin.
    if (p === '/api/teacher/request' || p.startsWith('/api/admin/teacher-requests')) {
      if (s.teacherDown) return reply(req, 503, { error: 'unavailable' })
      if (!s.signedIn) return reply(req, 401, { error: 'unauthorized' })
      if (m !== 'GET' && h['x-tct'] !== '1') return reply(req, 403, { error: 'forbidden' })
      if (p === '/api/teacher/request') {
        if (s.role !== 'user') return reply(req, 200, { status: 'approved' })
        if (m === 'GET') return reply(req, 200, s.teacher.status === 'none' ? { status: 'none' } : { ...s.teacher })
        if (typeof body.note === 'string' && Array.from(body.note).length > 300) return reply(req, 400, { error: 'bad_request', message: 'Keep the note to 300 characters' })
        if (s.teacher.status === 'pending') return reply(req, 200, { ...s.teacher })
        if (s.requestRate) return reply(req, 429, { error: 'rate_limited', message: 'Too many requests today. Please try again tomorrow' })
        s.teacher = { status: 'pending', note: typeof body.note === 'string' ? body.note : '', created: Date.now() }
        s.requests.push({ id: 'me-1', email: 'teacher@school.example', nickname: nickOf(), note: s.teacher.note, created: s.teacher.created })
        return reply(req, 201, { ...s.teacher })
      }
      if (s.role !== 'super') return reply(req, 403, { error: 'forbidden', message: 'Only the owner can change who is an admin' })
      if (p === '/api/admin/teacher-requests' && m === 'GET') return reply(req, 200, { requests: s.requests })
      const d = /^\/api\/admin\/teacher-requests\/([^/]+)\/(approve|decline)$/.exec(p)
      if (d && m === 'POST') {
        const r = s.requests.find((x) => x.id === d[1])
        if (!r) return reply(req, 404, { error: 'not_found' })
        s.requests = s.requests.filter((x) => x !== r)
        s.decisions.push({ id: r.id, what: d[2] })
        if (d[2] === 'approve') s.admins.push({ email: r.email, signedUp: true, since: Date.now() })
        return reply(req, 200, { ok: true, status: d[2] === 'approve' ? 'approved' : 'declined' })
      }
      return reply(req, 404, { error: 'not_found' })
    }
    // One-time admin invites: the owner creates (link once), lists (never the token) and revokes; any signed-in account redeems once.
    if (p === '/api/super/admin-invites' || p.startsWith('/api/super/admin-invites/') || p === '/api/admin-invites/redeem') {
      if (!s.signedIn) return reply(req, 401, { error: 'unauthorized' })
      if (m !== 'GET' && h['x-tct'] !== '1') return reply(req, 403, { error: 'forbidden' })
      const pub = (x) => ({ id: x.id, created: x.created, expires: x.expires, status: x.status, usedAt: x.usedAt ?? null, revokedAt: x.revokedAt ?? null, usedBy: x.usedBy ?? null })
      if (p === '/api/admin-invites/redeem' && m === 'POST') {
        if (s.role !== 'user') return reply(req, 200, { ok: true, status: 'already', role: s.role })
        const inv = s.invites.find((x) => x.token === body.token && x.status === 'unused')
        if (!inv) return reply(req, 400, { error: 'bad_code', message: 'This invite link does not work' })
        inv.status = 'used'; inv.usedAt = Date.now(); inv.usedBy = { email: 'teacher@school.example', nickname: nickOf() }
        s.role = 'admin'
        return reply(req, 200, { ok: true, status: 'granted', role: 'admin' })
      }
      if (s.role !== 'super') return reply(req, 403, { error: 'forbidden', message: 'Only the owner can change who is an admin' })
      if (p === '/api/super/admin-invites' && m === 'GET') return reply(req, 200, { ttlDays: 7, invites: [...s.invites].reverse().map(pub) })
      if (p === '/api/super/admin-invites' && m === 'POST') {
        const token = createHash('sha256').update('invite-' + s.invites.length + '-' + Math.random()).digest('base64url').slice(0, 43)
        const inv = { id: 'inv-' + (s.invites.length + 1), token, created: Date.now(), expires: Date.now() + 7 * 86_400_000, status: 'unused' }
        s.invites.push(inv)
        return reply(req, 201, { invite: pub(inv), link: `${url.origin}/#admin-invite=${token}` })
      }
      const rv = /^\/api\/super\/admin-invites\/([^/]+)$/.exec(p)
      if (rv && m === 'DELETE') {
        const inv = s.invites.find((x) => x.id === rv[1])
        if (!inv) return reply(req, 404, { error: 'not_found' })
        if (inv.status === 'used') return reply(req, 409, { error: 'conflict', message: 'This invite was already used' })
        inv.status = 'revoked'; inv.revokedAt = Date.now()
        return reply(req, 200, { ok: true, status: 'revoked' })
      }
      return reply(req, 404, { error: 'not_found' })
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
    // The owner's feedback inbox (worker/routes/feedback.ts): read-only here, two messages (one unread).
    if (p === '/api/admin/feedback' && m === 'GET') {
      if (s.role !== 'super') return reply(req, 403, { error: 'forbidden' })
      const items = [
        { id: 'fb-1', created: Date.now() - 3_600_000, category: 'idea', message: 'Please add more listening practice.', signedIn: true, userAgent: 'Mozilla/5.0 (Test)', appVersion: 'abc1234', lang: 'en', read: false },
        { id: 'fb-2', created: Date.now() - 86_400_000, category: 'bug', message: 'The audio stopped once.', signedIn: false, userAgent: '', appVersion: '', lang: 'zh-TW', read: true },
      ]
      return reply(req, 200, { items, page: 1, pageSize: 50, total: items.length, unread: 1 })
    }
    if (!p.startsWith('/api/board')) return reply(req, 404, { error: 'not_found' })
    if (!s.leaderboard) return reply(req, 404, { error: 'not_found' })
    if (!s.signedIn) return reply(req, 401, { error: 'unauthorized' })
    if (m !== 'GET' && h['x-tct'] !== '1') return reply(req, 403, { error: 'forbidden' })
    if (p === '/api/board/me' && m === 'GET') {
      return reply(req, 200, { role: s.role, canCreateGroups: s.role !== 'user', profile: profileJson(), avatars: AVATARS, groups: s.groups.map(groupJson), week: { start: mondayOf(Date.now()), xp: s.me.xp, activeDays: s.me.days }, limits: { maxGroups: 5, memberCap: 60 } })
    }
    if (p === '/api/board/me' && m === 'DELETE') {
      s.groups = []; s.profile = { custom: null, avatar: '🦦', nick: 'Brave Otter' }
      return reply(req, 200, { ok: true })
    }
    if (p === '/api/board/profile' && m === 'PUT') {
      if (body.avatar) s.profile.avatar = body.avatar
      if ('nickname' in body) s.profile.custom = body.nickname || null
      return reply(req, 200, { profile: profileJson() })
    }
    if (p === '/api/board/groups' && m === 'POST') {
      if (s.role === 'user') return reply(req, 403, { error: 'forbidden', message: 'Only group admins can create groups. Ask your teacher for a code and use Join with a code' })
      const id = 'grp-club-' + (s.groups.length + 1) + '-xyz'
      const g = { id, name: body.name, code: NEW_CODE, myRole: 'owner', members: newGroupEmpty ? [] : [
        { key: key(id, 'Calm'), nick: 'Calm Panda', avatar: '🐼', role: 'member', reported: false, xp: 10, days: 1, lastXp: 0, lastDays: 0 },
        { key: key(id, 'Odd'), nick: 'Odd Fox', avatar: '🦊', role: 'member', reported: true, xp: 20, days: 1, lastXp: 0, lastDays: 0 },
      ] }
      s.groups.push(g)
      return reply(req, 201, { group: groupJson(g), code: NEW_CODE })
    }
    if (p === '/api/board/join' && m === 'POST') {
      if (s.rateLimited) return reply(req, 429, { error: 'rate_limited', message: 'Too many tries.' })
      const code = String(body.code ?? '')
      const g = [classGroup, ...s.groups].find((x) => x.code === code)
      if (!g) return reply(req, 400, { error: 'bad_code', message: 'That code did not work' })
      // A nickname chosen at join is validated first; an invalid one fails the whole join (nothing is joined or renamed).
      let chosen = null
      if (body.nickname !== undefined && body.nickname !== '') {
        if (!s.customNames || !nameOk(body.nickname)) return reply(req, 400, { error: 'bad_request', message: 'That name cannot be used' })
        chosen = String(body.nickname).normalize('NFKC').replace(/\s+/g, ' ').trim()
      }
      if (body.avatar !== undefined && (typeof body.avatar !== 'string' || body.avatar === rejectAvatar)) return reply(req, 400, { error: 'bad_request', message: 'Pick one of the offered avatars' })
      if (!s.groups.includes(g)) { s.groups.push(g); if (chosen) s.profile.custom = chosen; if (body.avatar) s.profile.avatar = body.avatar } // members are always shown to their group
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
      if (s.membersFail > 0) { s.membersFail--; return reply(req, 500, { error: 'server_error' }) }
      const membersBody = { members: [{ key: meKey(g), nickname: nickOf(), avatar: s.profile.avatar, role: g.myRole ?? 'member', reported: false, isMe: true, underReview: false }, ...g.members.map((x) => ({ key: x.key, nickname: x.nick, avatar: x.avatar, role: x.role, reported: x.reported, isMe: false, underReview: !!x.underReview }))] }
      if (s.membersDelay) return void setTimeout(() => reply(req, 200, membersBody), s.membersDelay)
      return reply(req, 200, membersBody)
    }
    const mem = /^\/api\/board\/groups\/([^/]+)\/members\/([^/]+)(\/clear-report|\/role|\/nickname)?$/.exec(p)
    if (mem) {
      const g = s.groups.find((x) => x.id === mem[1])
      if (g && !canManage(g)) return reply(req, 403, { error: 'forbidden', message: 'Only group admins can manage this group' })
      const t = g?.members.find((x) => x.key === mem[2])
      if (!g || !t) return reply(req, 404, { error: 'not_found' })
      if (mem[3] === '/nickname') {
        if (m !== 'PUT') return reply(req, 404, { error: 'not_found' })
        if (!s.customNames || !nameOk(body.nickname)) return reply(req, 400, { error: 'bad_request', message: 'That name cannot be used' })
        t.nick = String(body.nickname).normalize('NFKC').replace(/\s+/g, ' ').trim()
        return reply(req, 200, { ok: true, nickname: t.nick })
      }
      if (mem[3] === '/role') {
        if (body.role !== 'admin' && body.role !== 'member') return reply(req, 400, { error: 'bad_request' })
        if (t.role === 'owner') return reply(req, 409, { error: 'conflict', message: 'The group owner is always an admin' })
        t.role = body.role
        return reply(req, 200, { ok: true, role: body.role })
      }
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

// 'Settings' means Settings > Account here (the Admins section lives there).
const tab = (page, label) => (label === 'Settings' ? openSettings(page, 'Account') : page.evaluate((label) => { [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === label)?.click() }, label))
const click = async (page, label, sel = '.lb button') => {
  // A button that is still appearing (a row expanding, a panel loading) is waited for, up to 8 s: slow runners need it.
  const find = (label, sel) => {
    const b = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim() === label || e.getAttribute('aria-label') === label)
    return !!b && !b.disabled
  }
  await page.waitForFunction(find, { timeout: 8000 }, label, sel).catch(() => {})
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
/** Expands a member row in the admin tools (the whole row is a button). */
const memberRow = (page, name) => page.evaluate((name) => {
  const b = [...document.querySelectorAll('.lb-m-row')].find((e) => e.textContent.includes(name))
  if (!b) return false
  b.scrollIntoView({ block: 'center' }); b.click(); return true
}, name)
const expandedRows = (page) => page.$$eval('.lb-m-row[aria-expanded=true]', (bs) => bs.map((b) => b.textContent.replace(/\s+/g, ' ').trim()))
/** The Friends tab (learner and admin alike) opens on the "Join with a code" form when the person is in no group. */
const toJoinForm = async (page) => {
  await waitText(page, /Find your group/)
  if (await page.$('.lb-code')) return
  const ok = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.lb-linkbtn')].find((e) => /Join (a different group )?with a code/.test(e.textContent))
    if (!b) return false
    b.scrollIntoView({ block: 'center' }); b.click(); return true
  })
  if (!ok) throw new Error('no "Join with a code" link')
  await page.waitForSelector('.lb-code', { timeout: 6000 })
}
/** Opens a row: 'admin-tools' / 'super-tools' on Friends, 'members' / 'lessons' / 'invite' on the Admin tools list, or 'people' / 'feedback' / 'admins' on the Super admin tools list. */
const openRow = async (page, row) => {
  await page.waitForSelector(`[data-admin-row="${row}"]`, { timeout: 8000 })
  await page.evaluate((row) => { const b = document.querySelector(`[data-admin-row="${row}"]`); b.scrollIntoView({ block: 'center' }); b.click() }, row)
}
const openAdmin = async (page) => { await openRow(page, 'admin-tools'); await page.waitForSelector('#lb-admin-h', { timeout: 8000 }) }
const openTool = async (page, row, heading) => {
  await openRow(page, row)
  await waitFor(page, (h) => document.querySelector('#lb-admin-sub-h')?.textContent === h, heading)
}
/** From wherever in the admin pages back to the Friends board. */
const toFriends = async (page) => {
  if (await page.$('#lb-admin-sub-h')) await click(page, 'Back to Admin tools', '.lb-page button')
  await page.waitForSelector('#lb-admin-h', { timeout: 6000 })
  await click(page, 'Back to Friends', '.lb-page button')
  await page.waitForSelector('section.lb .lb-manage, section.lb .lb-table-wrap, section.lb .lb-empty', { timeout: 6000 })
}
const NOTICE_JOIN = 'Members of this group will see your nickname (Brave Otter 🦦), emoji and weekly XP and rank. Your email is never shown.'
const snap = async (page, name) => page.screenshot({ path: resolve(ARTIFACTS, `board-${name}.png`), fullPage: true })

async function open(page, opts) {
  await page.setBypassServiceWorker(true)
  await page.setRequestInterception(true)
  // These tests are about Friends/Settings, not the first-launch screen (see landing.mjs).
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.landing', 'skipped'); localStorage.setItem('tctrainer.intro', '{"v":1,"at":1}') } catch { /* ignore */ } })
  if (opts?.uiLang) await zhInterface(page)
  const s = installFake(page, opts)
  await page.goto(env.base + (opts?.path ?? '/'), { waitUntil: 'networkidle0' })
  return s
}

/** Starts the app in the Chinese interface (Settings > Language: 繁體中文). Call before the first goto. */
export const zhInterface = (page) => page.evaluateOnNewDocument(() => { try { localStorage.setItem('tctrainer.settings', JSON.stringify({ uiLang: 'zh-TW' })) } catch { /* ignore */ } })

/** What the fake server's people and groups are called: user content, never translated. */
export const FAKE_NAMES = [
  ...OTHERS.map((o) => o[0]), 'Brave Otter', 'Ana Teacher', 'Ben Learner', 'Cy Flagged', 'Di Solo', 'Class 3B', 'Class 9Z', 'Study Club', 'Quick Panda', 'Calm Otter', 'I teach Class 3B',
]

/**
 * Runs in the page: the English words (3+ letters) left in a screen of the Chinese interface, visible text plus aria-labels,
 * after taking out what is never translated (user names and group names, emails, typed text, lesson titles and English
 * meanings, the feedback messages and their technical line, "TC Trainer", "XP", "QR", "PDF").
 */
export function englishLeft({ sel, names }) {
  const root = document.querySelector(sel)
  if (!root) return [`<no ${sel}>`]
  const c = root.cloneNode(true)
  c.querySelectorAll('input, textarea, select option, svg, .lb-person-mail, .lb-person-mail-full, .req-email, .lb-invite-code, .lb-pick .note, .lb-focus-name .note, .fb-tech, .fb-message').forEach((e) => e.remove())
  let text = c.textContent + ' ' + [root, ...root.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label') ?? '').join(' ')
  for (const n of [...names].sort((a, b) => b.length - a.length)) text = text.split(n).join(' ')
  text = text.replace(/\S+@\S+/g, ' ').replace(/Learner \d+/g, ' ').replace(/TC Trainer|XP|QR|PDF|App/g, ' ')
  return [...new Set(text.match(/[A-Za-z]{3,}/g) ?? [])]
}

export async function board() {
  console.log('\n== Friends: groups, board, settings, group admin tools, offline, flags, layout ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length

  // ---- tab visibility: flag off, signed out -------------------------------------------------------------
  {
    const page = await newPage(ctx, { tag: TAG })
    await open(page, { leaderboard: false })
    await wait(300)
    check('flag off: tab bar stays at 4 tabs, no Friends', JSON.stringify(await tabLabels(page)) === '["Study","Progress","Tools","Settings"]', JSON.stringify(await tabLabels(page)))
    await page.close()
  }
  {
    const page = await newPage(ctx, { tag: TAG })
    await open(page, { signedIn: false })
    await wait(300)
    check('signed out (leaderboard flag on): no Friends tab', JSON.stringify(await tabLabels(page)) === '["Study","Progress","Tools","Settings"]', JSON.stringify(await tabLabels(page)))
    await page.close()
  }

  // ---- first visit ----------------------------------------------------------------------------------------
  const page = await newPage(ctx, { tag: TAG })
  const fake = await open(page)
  await waitFor(page, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
  check('signed in + flag on: the tab bar has 5 tabs including Friends', JSON.stringify(await tabLabels(page)) === '["Study","Progress","Friends","Tools","Settings"]', JSON.stringify(await tabLabels(page)))
  const tabBox = await page.$$eval('nav.tabs button', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return { l: r.left, r: r.right, h: r.height, sw: b.scrollWidth, cw: b.clientWidth } }))
  check('tab bar at 390: targets at least 44px, no overlap, no clipped labels', tabBox.every((b, i) => b.h >= 43.5 && b.sw <= b.cw + 1 && (i === 0 || b.l >= tabBox[i - 1].r - 0.5)), JSON.stringify(tabBox))
  await tab(page, 'Friends')
  await page.waitForSelector('section.lb #lb-step-h', { timeout: 6000 })
  let t = await lbText(page)
  check('no "Friends" page heading: the section is labelled, and starts straight at its own step', !(await page.$$eval('section.lb h2', (hs) => hs.some((h) => h.textContent.trim() === 'Friends'))) && (await page.$eval('section.lb', (e) => e.getAttribute('aria-label'))) === 'Friends' && !/^Friends\b/.test(t ?? ''), t ?? '')
  check('first visit (admin, no group): the learner tab: Find your group with Join with a code, Create a group below it and an Admin tools row; no "Your groups" block, no checklist, no tick box, no hide/show wording', /^Find your group/.test(t ?? '') && /Join with a code/.test(t ?? '') && /Create a group/.test(t ?? '') && /Admin tools/.test(t ?? '') && !/Your groups|steps done|Share the invite link/.test(t ?? '') && !(await page.$('.lb input[type=checkbox]')) && !/Turn on|Show me|Keep me hidden|Hide my rank|stay hidden|Compare your weekly/i.test(t ?? ''), t ?? '')
  const hoFirst = await page.evaluate(headingOutline)
  check('Friends: one h1, heading levels in order (A10)', hoFirst.h1 === 1 && hoFirst.jumps.length === 0, JSON.stringify(hoFirst))
  check('first visit: nothing is fetched about other people', !fake.calls.some((c) => c.path === '/api/board' && c.m === 'GET'))
  await snap(page, 'groups-light-390')

  // ---- join with a wrong then the right code ---------------------------------------------------------------
  await toJoinForm(page)
  check('admin: the join form is right there with its heading', /Join with a code/.test(await page.$eval('section.lb', (e) => e.innerText)) && !!(await page.$('.lb-code')))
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
  check('join form: says plainly, before joining, that members see nickname, emoji, weekly XP and rank; email never shown; no tick box', (await page.$eval('.lb-join-notice', (e) => e.textContent.trim())) === NOTICE_JOIN && !(await page.$('.lb input[type=checkbox]')))
  await click(page, 'Join group')
  await page.waitForSelector('table.lb-table', { timeout: 6000 })
  const join = fake.calls.filter((c) => c.path === '/api/board/join').pop()
  const joinAt = fake.calls.lastIndexOf(join)
  check('join triggers a forced refresh straight away (GET /api/board/me and GET /api/board after the POST)', fake.calls.slice(joinAt + 1).some((c) => c.path === '/api/board/me' && c.m === 'GET') && fake.calls.slice(joinAt + 1).some((c) => c.path === '/api/board' && c.m === 'GET'))
  check('right code sent normalised as ABCD2345 with X-TCT, and nothing else (no visibility option)', join.body.code === 'ABCD2345' && Object.keys(join.body).length === 1 && join.tct === '1', JSON.stringify(join.body))
  check('joined and shown: the board lists the other members', (await page.$$eval('table.lb-table tbody th[scope=row]', (r) => r.length)) >= 10)
  check('joined: focus moves to the board heading and the live region announces it', (await focusedId(page)) === 'lb-step-h' && /You joined Class 3B/.test(await page.$eval('.lb-notice[role=status][aria-live=polite]', (e) => e.textContent)))

  // ---- the board ---------------------------------------------------------------------------------------------
  t = await lbText(page)
  check('board: group name, member count and the ranking controls, with no week dropdown', /Class 3B/.test(t ?? '') && /15 members/.test(t ?? '') && !/shown on the board/.test(t ?? '') && /Weekly XP/.test(t ?? '') && /Steady learners/.test(t ?? '') && !(await page.$('.lb-controls select')) && !(await page.$('.lb-controls label')))
  check('board: no "you have earned" / rank sentences, no "practise" spelling, no loss or pressure words', !/you have earned|you earned|You are number|Everyone starts the week|practised|practise|Your rank is|hidden from your group/i.test(t ?? '') && !/overtaken|demot|relegat|lost|losing|hurry|ends in|countdown|left to/i.test(t ?? ''), t ?? '')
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
  check('table: every member is listed (15 rows), no "learners next to you" gap row, You is the 13th row', data.length === 15 && !tbl.rows.some((r) => /next to you/.test(r.tds[0] ?? '')) && data[12].name.includes('(You)'), JSON.stringify(tbl.rows.map((r) => r.name ?? r.tds[0])))
  check('table: the member count in the header agrees with the rows', /15 members/.test((await lbText(page)) ?? '') && data.length === 15)
  const youRow = data.find((r) => r.name.includes('(You)'))
  check('your row is marked by text "(You)" and rank 13, not by colour alone', !!youRow && youRow.rank === '13' && youRow.cls === 'lb-me', JSON.stringify(youRow))
  check('your row has aria-current', await page.$eval('tr.lb-me', (r) => r.getAttribute('aria-current') === 'true'))
  check('days shown as "N of 7"', data[0].tds.some((c) => c === '6 of 7'))
  check('"as of" time and a Refresh button', /As of (just now|\d+ minutes? ago)/.test(t ?? '') && /Refresh/.test(t ?? ''), t ?? '')
    const boardCall = fake.calls.find((c) => c.path === '/api/board' && c.m === 'GET')
  check('GET /api/board sent group and view, no week for "this week"', boardCall.query.group === 'grp-class3b-001' && boardCall.query.view === 'xp' && boardCall.query.week === undefined, JSON.stringify(boardCall.query))
  check('every row has a Report button for others, none for You', (await page.$$eval('tbody tr', (rs) => rs.filter((r) => r.querySelector('th[scope=row]')).every((r) => !!r.querySelector('.lb-report') === !r.classList.contains('lb-me')))))
  check('report buttons are 44px wide and tall', await page.$$eval('.lb-report', (bs) => bs.every((b) => { const r = b.getBoundingClientRect(); return r.width >= 43.5 && r.height >= 43.5 })))
  await snap(page, 'board-light-390')

  // steady view
  await click(page, 'Steady learners')
  await waitFor(page, () => document.querySelector('.lb-seg button[aria-pressed=true]')?.textContent === 'Steady learners')
  await waitFor(page, () => document.querySelector('.lb-table caption')?.textContent.startsWith('Days practiced'))
  const steady = fake.calls.filter((c) => c.path === '/api/board' && c.query.view === 'steady')
  check('steady view requests view=steady and the caption says "Days practiced"', steady.length >= 1)
  const firstRow = await page.$eval('tbody tr', (r) => r.cells[1].textContent + '|' + r.cells[3].textContent)
  check('steady view puts the most active days first', /Calm Panda/.test(firstRow) && /6 of 7/.test(firstRow), firstRow)
  await click(page, 'Weekly XP')

  // the week is always this week for now: no picker, no week parameter ever sent
  check('no week is ever requested (this week only)', !fake.calls.some((c) => c.path === '/api/board' && c.query.week))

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

  // the Refresh button always forces a real fetch, even inside the one-minute throttle
  const boardGets = () => fake.calls.filter((c) => c.path === '/api/board' && c.m === 'GET').length
  const before = boardGets()
  await click(page, 'Refresh')
  await waitText(page, /Updated\./)
  check('Refresh within a minute still fetches (forced), never "Already up to date"', boardGets() > before && !/Already up to date/.test((await lbText(page)) ?? ''))
  // opening Friends: a quick return (under ~10 s) does not refetch, a stale one (older than ~10 s) does
  let n0 = boardGets()
  await tab(page, 'Study')
  await tab(page, 'Friends')
  await page.waitForSelector('table.lb-table', { timeout: 6000 })
  await wait(400)
  check('re-opening Friends within 10 s does not refetch', boardGets() === n0, String(boardGets() - n0))
  await tab(page, 'Study')
  await page.evaluate(() => { const o = Date.now; Date.now = () => o() + 11_000 })
  await tab(page, 'Friends')
  await waitFor(page, () => !!document.querySelector('table.lb-table'))
  await wait(600)
  check('opening Friends with data older than 10 s refetches (inside the one-minute throttle)', boardGets() > n0, String(boardGets() - n0))
  n0 = boardGets()
  await page.evaluate(() => { const o = Date.now; Date.now = () => o() + 61_000 })
  await click(page, 'Refresh')
  await waitText(page, /Updated\./)
  check('after a minute Refresh fetches again', boardGets() > n0)

  // ---- settings: no privacy options any more ---------------------------------------------------------------------
  await click(page, 'Friends settings')
  await waitText(page, /Friends settings/)
  check('settings: focus moves to the settings heading', (await focusedId(page)) === 'lb-step-h')
  const hoSettings = await page.evaluate(headingOutline)
  check('Friends settings: one h1, heading levels in order (h2 Friends settings, h3 sections)', hoSettings.h1 === 1 && hoSettings.jumps.length === 0 && hoSettings.levels.includes(3), JSON.stringify(hoSettings))
  t = await lbText(page)
  check('settings: nickname and emoji / leave / delete are there; no Privacy, Show me, Hide my rank', /Nickname and emoji/.test(t ?? '') && /Leave group/.test(t ?? '') && /Delete my leaderboard data/.test(t ?? '') && !/Privacy|Show me|Hide my rank|hidden from your group/i.test(t ?? '') && !(await page.$('.lb input[type=checkbox]')), t ?? '')
  check('settings: 24 emoji in a radio group, the current one selected', (await page.$$eval('.lb-emoji input', (is) => is.length)) === 24 && (await page.$eval('.lb-emoji input:checked', (i) => i.value)) === '🦦')
  check('settings: no custom-name field (not allowed)', !(await page.$('.lb-profile input:not([type=radio])')))
  await snap(page, 'settings-light-390')
  await page.evaluate(() => document.querySelectorAll('.lb-emoji input')[1].click())
  await click(page, 'Save')
  await waitText(page, /Saved\./)
  const put = fake.calls.find((c) => c.path === '/api/board/profile')
  check('saving sends PUT {avatar} with X-TCT and no visibility fields', put?.m === 'PUT' && put.body.avatar === '🐼' && !('visible' in put.body) && !('showRank' in put.body) && put.tct === '1', JSON.stringify(put))
  await click(page, 'Back to board')
  await page.waitForSelector('table.lb-table', { timeout: 6000 })

  // ---- create a group: the code is shown once -------------------------------------------------------------------
  await click(page, 'Friends settings')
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
  // Show QR code: a scannable code of the invite link (decoded here with jsQR from the picture on screen), dark on white.
  check('"Show QR code" is offered, collapsed at first', await page.evaluate(() => { const b = document.querySelector('.lb-code-panel [data-qr-toggle]'); return b?.textContent === 'Show QR code' && b.getAttribute('aria-expanded') === 'false' && !document.querySelector('.lb-qr') }))
  await page.click('.lb-code-panel [data-qr-toggle]')
  await page.waitForSelector('.lb-qr-img path', { timeout: 6000 })
  await page.addScriptTag({ path: resolve(ROOT, 'node_modules/jsqr/dist/jsQR.js') })
  const qr = await page.evaluate(async () => {
    const svg = document.querySelector('.lb-qr-img')
    const r = svg.getBoundingClientRect()
    const img = new Image()
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg))
    await img.decode()
    const c = document.createElement('canvas'); c.width = 400; c.height = 400
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 400, 400)
    const d = g.getImageData(0, 0, 400, 400)
    const res = window.jsQR(d.data, 400, 400)
    return { text: res?.data ?? null, w: r.width, panelW: document.querySelector('.lb-code-panel').getBoundingClientRect().width, label: svg.getAttribute('aria-label'), expanded: document.querySelector('[data-qr-toggle]').getAttribute('aria-expanded'), btn: document.querySelector('[data-qr-toggle]').textContent }
  })
  check('the QR code decodes to the invite link, fits the panel, is labelled, and the toggle says Hide QR code', qr.text === link('KMNPQRST') && qr.w >= 200 && qr.w <= qr.panelW && qr.label === 'QR code for the invite link' && qr.expanded === 'true' && qr.btn === 'Hide QR code', JSON.stringify(qr))
  check('"Save QR code picture" is offered under the code', await page.evaluate(() => [...document.querySelectorAll('.lb-qr button')].some((b) => b.textContent === 'Save QR code picture')))
  await page.click('.lb-code-panel [data-qr-toggle]')
  check('"Hide QR code" closes it', !(await page.$('.lb-qr')))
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

  // group admin tools in Study Club (on the board screen, not in settings)
  const clubId = fake.groups.find((g) => g.name === 'Study Club').id
  await page.select('.lb > .lb-select select', clubId)
  await waitText(page, /Study Club/)
  await waitText(page, /Admin tools/)
  check('Friends shows an "Admin tools" row, not the long section: no member list, no Weekly lessons editor, no Rotate code on the board screen', !!(await page.$('.lb-manage [data-admin-row=admin-tools]')) && !(await page.$('.lb-members-list, .lb-focus-admin')) && !/Show members|Load members|Rotate code/.test((await lbText(page)) ?? ''))
  await openAdmin(page)
  check('Admin tools is its own page: its heading has focus, "Back to Friends" comes first, the board is gone', (await focusedId(page)) === 'lb-admin-h' && /Back to Friends/.test(await page.$eval('.lb-page button', (b) => b.textContent)) && !(await page.$('table.lb-table')))
  check('admin tools list: Members, Weekly lessons and Invite link and code rows (44px), nothing loaded yet', JSON.stringify(await page.$$eval('.lb-admin-rows .settings-row-title', (e) => e.map((x) => x.textContent))) === JSON.stringify(['Members', 'Weekly lessons', 'Invite link and code']) && await page.$$eval('.lb-admin-rows .settings-row', (bs) => bs.every((b) => b.getBoundingClientRect().height >= 43.5)) && !(await page.$('.lb-members-list')) && !fake.calls.some((c) => c.path === `/api/board/groups/${clubId}/members`))
  check('admin tools: one managed group (the others are not admin-able), so no group dropdown', (await page.$$('.lb-page .lb-select')).length === 0)
  t = await lbText(page)
  check('admin tools: group size shown on the Members row', /3 of 60 places used/.test(t ?? ''), t ?? '')
  await openTool(page, 'members', 'Members')
  await waitText(page, /Odd Fox/)
  check('Members is its own page and the list loads by itself: no "Show members" button, GET /members sent, heading focused', !/Show members|Load members|Reload members/.test((await lbText(page)) ?? '') && fake.calls.some((c) => c.m === 'GET' && c.path === `/api/board/groups/${clubId}/members`) && (await focusedId(page)) === 'lb-admin-sub-h')
  t = await lbText(page)
  t = await lbText(page)
  check('members list: roles and a "Reported" tag, no emails', /Reported/.test(t ?? '') && /Owner/.test(t ?? '') && !/@/.test(t ?? ''))
  check('members list: no always-visible Remove / Make admin buttons, rows are collapsed buttons with aria-expanded=false', (await page.$$eval('.lb-m-row', (bs) => bs.length === 2 && bs.every((b) => b.getAttribute('aria-expanded') === 'false' && b.getBoundingClientRect().height >= 43.5))) && !(await page.$('.lb-m-panel')) && !/Remove|Make admin/.test(await page.$eval('.lb-members-list', (e) => e.innerText)))
  check('members list: the owner row (You) is plain text, not a button', (await page.$$eval('.lb-members-list li', (ls) => ls.length)) === 3 && !!(await page.$('.lb-m-static')))
  await memberRow(page, 'Calm Panda')
  await memberRow(page, 'Odd Fox')
  check('one row expanded at a time: opening Odd Fox closed Calm Panda', JSON.stringify(await expandedRows(page)).includes('Odd Fox') && (await expandedRows(page)).length === 1)
  check('expanded row: focus moves into its panel, actions are Report cleared / Make admin / Remove from group (44px)', await page.evaluate(() => {
    const panel = document.querySelector('.lb-m-panel'); const bs = [...panel.querySelectorAll('button')]
    return panel.contains(document.activeElement) && JSON.stringify(bs.map((b) => b.textContent)) === JSON.stringify(['Report cleared for Odd Fox', 'Make admin', 'Remove from group']) && bs.every((b) => b.getBoundingClientRect().height >= 43.5) && document.querySelector('.lb-m-row[aria-expanded=true]').getAttribute('aria-controls') === panel.id
  }))
  await click(page, 'Report cleared for Odd Fox', '.lb-m-panel button')
  await waitFor(page, () => !/Reported/.test(document.querySelector('.lb-owner').innerText))
  check('"Report cleared" calls clear-report, the tag goes and the row collapses with focus back on the row', fake.calls.some((c) => c.path.endsWith('/clear-report') && c.m === 'POST') && !(await page.$('.lb-m-panel')) && (await focusedId(page)).startsWith('lb-mrow-'))
  await memberRow(page, 'Calm Panda')
  await click(page, 'Make admin', '.lb-m-panel button')
  await waitFor(page, () => /Admin/.test(document.querySelector('.lb-members-list li:nth-child(2)')?.innerText ?? ''))
  const role1 = fake.calls.find((c) => c.path.endsWith(`/members/${key(clubId, 'Calm')}/role`))
  check('Make admin sends POST {role:"admin"} with X-TCT; the row gets an Admin tag', role1?.m === 'POST' && role1.body.role === 'admin' && role1.tct === '1' && /Admin/.test(await page.$eval('.lb-members-list', (e) => e.innerText)), JSON.stringify(role1))
  await memberRow(page, 'Calm Panda')
  check('an admin member now offers Remove admin instead of Make admin', JSON.stringify(await page.$$eval('.lb-m-panel button', (bs) => bs.map((b) => b.textContent))) === JSON.stringify(['Remove admin', 'Remove from group']))
  await click(page, 'Remove admin', '.lb-m-panel button')
  await waitFor(page, () => !/Admin/.test(document.querySelector('.lb-members-list li:nth-child(2)')?.innerText ?? ''))
  check('Remove admin sends POST {role:"member"} and the Admin tag goes', fake.calls.filter((c) => c.path.endsWith('/role')).pop().body.role === 'member')
  await memberRow(page, 'Odd Fox')
  await click(page, 'Remove from group', '.lb-m-panel button')
  check('Remove from group asks first (Cancel is focused), nothing sent yet', /Remove Odd Fox from Study Club\?/.test((await lbText(page)) ?? '') && (await page.evaluate(() => document.activeElement?.textContent === 'Cancel')) && !fake.calls.some((c) => c.m === 'DELETE' && c.path.includes('/members/')))
  await click(page, 'Cancel', '.lb-m-panel button')
  await click(page, 'Remove from group', '.lb-m-panel button')
  await click(page, 'Remove', '.lb-confirm button')
  await waitFor(page, () => !/Odd Fox/.test(document.querySelector('.lb-owner').innerText))
  check('Remove DELETEs the member after confirming', fake.calls.some((c) => c.m === 'DELETE' && c.path === `/api/board/groups/${clubId}/members/${key(clubId, 'Odd')}`))
  // the browser's Back button: one history entry per open page (Members, then Admin tools)
  await page.goBack()
  await waitFor(page, () => !!document.querySelector('#lb-admin-h'))
  check('browser Back from Members returns to the Admin tools list, focus on the Members row', await page.evaluate(() => document.activeElement?.dataset?.adminRow === 'members' || document.activeElement?.closest?.('[data-admin-row]')?.dataset.adminRow === 'members'))
  await page.goBack()
  await page.waitForSelector('table.lb-table', { timeout: 6000 })
  check('browser Back from Admin tools returns to Friends (the board), focus on its heading', !(await page.$('.lb-page')) && (await focusedId(page)) === 'lb-step-h')
  // the invite link and code page: the current link loads by itself; rotate replaces it in place
  await page.evaluate(() => { window.__shared = null; navigator.share = async (d) => { window.__shared = d } }) // a browser that can share
  await openAdmin(page)
  await openTool(page, 'invite', 'Invite link and code')
  await page.waitForSelector('.lb-code-panel .lb-link', { timeout: 6000 })
  check('Invite link and code: the current link is shown at once, from the admin-only endpoint (no Done button, no overlay)', fake.calls.some((c) => c.m === 'GET' && c.path === `/api/board/groups/${clubId}/invite`) && (await page.$eval('.lb-link', (i) => i.value)) === link('KMNPQRST') && !/Done/.test(await page.$eval('.lb-code-panel', (e) => e.innerText)) && !!(await page.$('.lb-page')))
  await click(page, 'Rotate code', '.lb-page button')
  await click(page, 'Make a new code')
  await waitFor(page, (v) => document.querySelector('.lb-link')?.value === v, link('WXYZ6789'))
  check('rotate code: the new code and link replace the old ones on the same page, announced', (await page.$eval('.lb-code-shown', (i) => i.value)) === 'WXYZ 6789' && !!(await page.$('.lb-page')) && /New code made/.test(await page.$eval('.lb-notice[role=status]', (e) => e.textContent)))
  await click(page, 'Share invite link', '.lb-code-panel button')
  await waitFor(page, () => !!window.__shared)
  const shared = await page.evaluate(() => window.__shared)
  check('Share invite link calls navigator.share with a short message and the link', shared.url === link('WXYZ6789') && /Join my group on TC Trainer/.test(shared.text) && !shared.text.includes('WXYZ'), JSON.stringify(shared))
  // Escape goes back one page; an old group without a stored copy asks for one rotation
  await page.keyboard.press('Escape')
  await waitFor(page, () => !!document.querySelector('#lb-admin-h') && !document.querySelector('#lb-admin-sub-h'))
  check('Escape on a tool page returns to the Admin tools list', !!(await page.$('#lb-admin-h')))
  fake.groups.find((g) => g.id === clubId).noEnc = true // as a group made before invite links existed
  await openTool(page, 'invite', 'Invite link and code')
  await waitText(page, /Rotate the code once to get a link you can share/)
  check('group without a stored copy: calm "rotate once" message, no panel', !(await page.$('.lb-code-panel')))
  await toFriends(page)
  check('Back to Admin tools, then Back to Friends: the board is shown again', !!(await page.$('table.lb-table')) && !(await page.$('.lb-page')))

  // leave
  await click(page, 'Friends settings')
  await waitText(page, /Friends settings/)
  await click(page, 'Leave group, Study Club')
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
  await click(page, 'Friends settings')
  await waitText(page, /Friends settings/)
  await click(page, 'Delete my leaderboard data')
  t = await lbText(page)
  check('delete: explains scope and that progress and sync are unaffected, safe button focused', /Your progress and sync are not affected\./.test(t ?? '') && (await page.evaluate(() => document.activeElement?.textContent === 'Cancel')), t ?? '')
  await click(page, 'Cancel')
  check('cancel deletes nothing', !fake.calls.some((c) => c.m === 'DELETE' && c.path === '/api/board/me'))
  await snap(page, 'delete-light-390')
  await click(page, 'Delete my leaderboard data')
  await click(page, 'Delete my leaderboard data', '.lb-confirm button')
  await waitText(page, /Find your group/)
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
      check(`tab bar: 5 tabs, 44px, one line each, no overlap or clipping (${w}px, ${scheme})`, boxes.length === 5 && boxes.every((b, i) => b.h >= 43.5 && b.h <= boxes[0].h + 0.5 && b.sw <= b.cw + 1 && (i === 0 || b.l >= boxes[i - 1].r - 0.5)) && boxes[4].r <= w, JSON.stringify(boxes))
      await tab(p, 'Friends')
      await p.waitForSelector('section.lb #lb-step-h')
      await waitText(p, /Find your group/)
      check(`no horizontal overflow, Find your group first run (${w}px, ${scheme})`, await noOverflow(p))
      check(`create form and join form fit inside the viewport, 44px targets (${w}px, ${scheme})`, await p.$$eval('.lb-chk-item, .lb button, .lb input', (els) => els.filter((e) => e.offsetParent).every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 0.5 && (e.matches('.lb-chk-item') || r.height >= 43.5) })))
      if (!(w === 390 && scheme === 'light')) await snap(p, `groups-${scheme}-${w}`)
      await toJoinForm(p)
      check(`join form fits inside the viewport, 44px targets (${w}px, ${scheme})`, await p.$$eval('.lb-join-notice, .lb button, .lb input.lb-code', (els) => els.filter((e) => e.offsetParent).every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 0.5 && (e.matches('.lb-join-notice') || r.height >= 43.5) })))
      if (await p.$('#lb-join-nick')) await p.type('#lb-join-nick', 'Kai Lee')
      await p.type('.lb-code', 'abcd2345')
      await click(p, 'Join group')
      await p.waitForSelector('table.lb-table')
      check(`no horizontal overflow, board (${w}px, ${scheme})`, await noOverflow(p))
      check(`board table fits its box without clipping (${w}px, ${scheme})`, await p.evaluate(() => { const w = document.querySelector('.lb-table-wrap'); return w.scrollWidth <= w.clientWidth + 1 }))
      check(`every control on the board is at least 44px (${w}px, ${scheme})`, await p.$$eval('.lb button, .lb select, .lb input:not([type=radio]):not([type=checkbox])', (els) => els.filter((e) => e.offsetParent).every((e) => e.getBoundingClientRect().height >= 43.5)))
      await snap(p, `board-${scheme}-${w}`)
      await click(p, 'Friends settings')
      await waitText(p, /Friends settings/)
      check(`no horizontal overflow, settings (${w}px, ${scheme})`, await noOverflow(p))
      check(`settings with custom names allowed shows the nickname field (${w}px, ${scheme})`, !!(await p.$('.lb-profile input:not([type=radio])')))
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
      await waitText(p, /Find your group/)
      t = await lbText(p)
      check(`plain user (${w}px): "Join with a code" is offered, "Create a group" is not`, /Join with a code/.test(t ?? '') && !/Create a group/.test(t ?? '') && !(await p.$('#lb-create-help')), t ?? '')
      check(`plain user (${w}px): calm copy tells them to ask for a code`, /Ask your teacher or group admin for a code/.test(t ?? ''))
      check(`plain user (${w}px): no horizontal overflow`, await noOverflow(p))
      if (await p.$('#lb-join-nick')) await p.type('#lb-join-nick', 'Kai Lee')
      await p.type('.lb-code', 'abcd2345')
      await click(p, 'Join group')
      await p.waitForSelector('table.lb-table')
      await click(p, 'Friends settings')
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
      await waitText(p, /Find your group/)
      t = await lbText(p)
      check(`admin (${w}px): Friends is the learner tab with Join with a code and Create a group, and an Admin tools row; no Your groups block`, /Create a group/.test(t ?? '') && /Join with a code/.test(t ?? '') && /Admin tools/.test(t ?? '') && !/Your groups/.test(t ?? ''))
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
      await p.waitForSelector('section.lb .lb-manage [data-admin-row=admin-tools]')
      t = await lbText(p)
      check(`owner (${w}px): Friends offers joining with a code and an Admin tools row, plus Super admin tools (owner only)`, /Join with a code/.test(t ?? '') && /Admin tools/.test(t ?? '') && !!(await p.$('[data-admin-row=super-tools]')), t ?? '')
      check(`owner (${w}px): the Create a group form is on the Friends tab`, /Create a group/.test(t ?? ''))
      await openAdmin(p)
      await waitText(p, /Class 9Z/)
      check(`owner (${w}px): the Admin tools page lists a group they are not in, with its size (7 places used), and Members / Rotate code are one tap away`, /7 of 60 places used/.test((await lbText(p)) ?? '') && !!(await p.$('[data-admin-row=members]')) && !!(await p.$('[data-admin-row=invite]')))
      check(`owner (${w}px): Admin tools page fits`, await noOverflow(p))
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
    await waitText(p, /Find your group/)
    f.role = 'user' // the global admin role was revoked behind the client's back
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
// Weekly lessons (focus): the learner's card and Focus ranking, the admin's tool, a disabled group, a plain user, layout.
// ---------------------------------------------------------------------------------------------------------------------

/** Signs the fake learner in, joins the class by code and waits for the board. */
async function joinClass(p) {
  await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
  await tab(p, 'Friends')
  await p.waitForSelector('section.lb #lb-step-h')
  await toJoinForm(p)
  if (await p.$('#lb-join-nick')) await p.type('#lb-join-nick', 'Kai Lee')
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
  console.log('\n== Friends: weekly lessons (learner card + ranking, admin tool, disabled group, layout) ==')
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

  // ---- the learner: card, practice button, Focus ranking ------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', focus: FOCUS })
    await joinClass(p)
    check('the weekly-lessons card is not on the Friends tab any more (it lives on Home)', !(await p.$('.lb-focus')) && !/This week's lessons|Practise this lesson|Practice this lesson/.test((await lbText(p)) ?? ''))
    check('the ranking control has a third segment, Focus', JSON.stringify(await segLabels(p)) === '["Weekly XP","Steady learners","Focus"]', JSON.stringify(await segLabels(p)))
    check('no edit controls for a plain user (no Weekly lessons tool on the board)', !(await p.$('.lb-focus-admin')) && !f.calls.some((c) => /\/focus$/.test(c.path)))

    await click(p, 'Focus', '.lb-seg button')
    await waitFor(p, () => document.querySelector('.lb-table caption')?.textContent.startsWith('Focus XP'))
    const req = f.calls.filter((c) => c.path === '/api/board' && c.query.view === 'focus')
    check('Focus requests view=focus for the group (no week for "this week")', req.length >= 1 && req[0].query.group === 'grp-class3b-001' && req[0].query.week === undefined, JSON.stringify(req[0]?.query))
    const heads = await p.$$eval('table.lb-table thead th', (hs) => hs.map((h) => h.textContent))
    check('focus table: Rank, Learner and XP only (no Days column)', !heads.includes('Days') && heads.includes('XP') && heads.includes('Learner'), JSON.stringify(heads))
    const rows = await focusRows(p)
    check('focus ranking: ties share a rank (1, 1, 3, 4, 4, ...), all 15 members listed (zeros included), and You are at 7 with 25 XP', JSON.stringify(rows.map((r) => r.rank)) === '["1","1","3","4","4","6","7","8","9","9","11","12","12","12","12"]' && /\(You\)/.test(rows[6].name) && rows[6].xp === '25', JSON.stringify(rows.map((r) => [r.rank, r.name, r.xp])))
    check('focus ranking: rows show focus XP (90, 90, 60 ...), not the weekly XP', rows[0].xp === '90' && rows[2].xp === '60' && rows.every((r) => r.cells === 4), JSON.stringify(rows.slice(0, 3)))
    const t = (await lbText(p)) ?? ''
    check('focus view: just the explainer and the rows, no "you have earned" or rank sentence, no pressure wording', /Focus ranks the XP you earn this week in the focus lessons only/.test(t) && !/you have earned|You are number/.test(t) && !LOSS.test(t), t)
    check('focus view: the Focus segment is the pressed one', await p.$eval('.lb-seg button[aria-pressed=true]', (b) => b.textContent === 'Focus'))
    check('focus view: no week is ever requested', !f.calls.some((c) => c.path === '/api/board' && c.query.week))
    await snap(p, 'focus-board-light-390')

    await click(p, 'Friends settings')
    await waitText(p, /Friends settings/)
    check('a plain user has no Weekly lessons tool in settings', !(await p.$('.lb-focus-admin')) && !/Weekly lessons/.test((await lbText(p)) ?? ''))
    await click(p, 'Back to board')
    await waitFor(p, () => document.querySelector('td.lb-rank'))

    // the admin switches the focus off: the card and the segment go quietly and the learner is back on Weekly XP
    f.groups[0].focus = { enabled: false, lessons: [] }
    await p.evaluate(() => { const o = Date.now; Date.now = () => o() + 61_000 })
    await click(p, 'Refresh')
    await waitFor(p, () => document.querySelectorAll('.lb-controls .lb-seg button').length === 2)
    await waitFor(p, () => document.querySelector('.lb-seg button[aria-pressed=true]')?.textContent === 'Weekly XP')
    const after = (await lbText(p)) ?? ''
    check('focus switched off: the Focus button disappears, the board returns to Weekly XP, no error', !(await p.$('.lb [role=alert]')), after)
    await p.close()
  }

  // ---- the admin's tool ----------------------------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin', ownClass: true })
    await joinClass(p)
    check('admin, no focus yet: the board shows no Focus button', JSON.stringify(await segLabels(p)) === '["Weekly XP","Steady learners"]')
    await openAdmin(p)
    await openTool(p, 'lessons', 'Weekly lessons')
    await p.waitForSelector('.lb-focus-admin .lb-check')
    check('admin tools: Weekly lessons is its own page and starts switched off, Save disabled that starts switched off, Save disabled', /Weekly lessons/.test(await p.$eval('#lb-admin-sub-h', (e) => e.textContent)) && !(await p.$eval('.lb-focus-admin .lb-check input', (i) => i.checked)) && (await p.$eval('.lb-focus-admin .buttons .primary', (b) => b.disabled)))
    check('admin tools: nothing is sent until Save (only a GET of the current setting)', f.calls.filter((c) => /\/focus$/.test(c.path)).every((c) => c.m === 'GET'))
    await p.evaluate(() => document.querySelector('.lb-focus-admin > .lb-check input').click())
    await p.waitForSelector('.lb-pick')
    check('switching on asks for at least one lesson and keeps Save disabled', /Pick at least one lesson/.test(await p.$eval('.lb-focus-admin', (e) => e.innerText)) && (await p.$eval('.lb-focus-admin .buttons .primary', (b) => b.disabled)))
    await p.select('.lb-focus-admin .lb-select select', '2')
    check('book picker lists the lessons of the book with their titles', (await p.$$eval('.lb-pick li', (l) => l.length)) === 10 && /Braised Fish/.test(await p.$eval('.lb-pick', (e) => e.innerText)))
    check('a clickable lesson row is at least 44px tall', await p.$$eval('.lb-pick .lb-check', (ls) => ls.every((l) => l.getBoundingClientRect().height >= 43.5)))
    await clickLesson(p, 3); await clickLesson(p, 4)
    check('chosen lessons show as chips: Book 2 · Lesson 3 and Lesson 4', JSON.stringify(await chipsText(p)) === JSON.stringify(['Book 2 · Lesson 3', 'Book 2 · Lesson 4']), JSON.stringify(await chipsText(p)))
    check('chip remove buttons are 44px and named', await p.$$eval('.lb-chip-x', (bs) => bs.length === 2 && bs.every((b) => { const r = b.getBoundingClientRect(); return r.width >= 43.5 && r.height >= 43.5 && /^Remove Book 2 lesson [34]$/.test(b.getAttribute('aria-label')) })))
    await snap(p, 'focus-admin-light-390')
    await click(p, 'Save lessons')
    await waitText(p, /Lessons saved\. Class 3B will see these 2 lessons this week\./)
    const put = f.calls.find((c) => /\/focus$/.test(c.path) && c.m === 'PUT')
    check('Save sends PUT {enabled, lessons, from:"now"} with X-TCT', put?.tct === '1' && put.body.enabled === true && JSON.stringify(put.body.lessons) === JSON.stringify(FOCUS) && put.body.from === 'now', JSON.stringify(put))
    check('the confirmation is calm and the live region carries it', /Lessons saved/.test(await p.$eval('.lb-notice[role=status]', (e) => e.textContent)) && !LOSS.test(await p.$eval('.lb-notice', (e) => e.textContent)))
    check('Save is disabled again once nothing differs from what is saved', await p.$eval('.lb-focus-admin .buttons .primary', (b) => b.disabled))

    // the limit: at most five lessons
    await p.select('.lb-focus-admin .lb-select select', '1')
    await clickLesson(p, 1); await clickLesson(p, 2); await clickLesson(p, 3)
    check('five lessons chosen', (await chipsText(p)).length === 5, JSON.stringify(await chipsText(p)))
    await clickLesson(p, 4)
    await waitText(p, /That is the most you can pick \(5\)/)
    check('a sixth lesson is refused with a calm message and nothing changes', (await chipsText(p)).length === 5 && !(await p.$eval('.lb-pick li:nth-child(4) input', (i) => i.checked)))
    await snap(p, 'focus-admin-limit-light-390')
    // go back to the saved two
    for (const n of [1, 2, 3]) await clickLesson(p, n)
    check('removing lessons frees places again', JSON.stringify(await chipsText(p)) === JSON.stringify(['Book 2 · Lesson 3', 'Book 2 · Lesson 4']))

    // the board now has the Focus segment (back on Friends)
    await toFriends(p)
    await waitFor(p, () => document.querySelectorAll('.lb-controls .lb-seg button').length === 3)
    check('after saving, the group sees the Focus segment', JSON.stringify(await segLabels(p)) === '["Weekly XP","Steady learners","Focus"]')

    // from next week, switched off: this week stays as it is
    await openAdmin(p)
    await openTool(p, 'lessons', 'Weekly lessons')
    await p.waitForSelector('.lb-focus-admin .lb-check')
    await p.evaluate(() => document.querySelector('.lb-focus-admin > .lb-check input').click())
    await p.evaluate(() => [...document.querySelectorAll('.lb-seg-opt')].find((l) => /Next week/.test(l.textContent)).querySelector('input').click())
    await click(p, 'Save lessons')
    await waitText(p, /Weekly lessons are off for Class 3B/)
    const put2 = f.calls.filter((c) => /\/focus$/.test(c.path) && c.m === 'PUT').pop()
    check('"Next week" + off sends from:"next" and enabled:false (the list is kept)', put2.body.from === 'next' && put2.body.enabled === false && JSON.stringify(put2.body.lessons) === JSON.stringify(FOCUS), JSON.stringify(put2.body))
    await waitText(p, /Saved: the weekly lessons switch off on \d+ \w+\./)
    await toFriends(p)
    check('a change saved for next week leaves this week\'s Focus segment in place', JSON.stringify(await segLabels(p)) === '["Weekly XP","Steady learners","Focus"]')

    await p.close()
  }
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin', ownClass: true, focus: FOCUS })
    await joinClass(p)
    await openAdmin(p)
    await openTool(p, 'lessons', 'Weekly lessons')
    await p.waitForSelector('.lb-focus-admin .lb-pick')
    check('an existing focus is loaded into the tool: switched on with its lessons', (await chipsText(p)).length === 2)
    f.groups[0].myRole = 'member' // admin rights removed behind the client's back
    await p.evaluate(() => [...document.querySelectorAll('.lb-chip-x')][1].click())
    await click(p, 'Save lessons')
    await waitText(p, /You can't change the weekly lessons of this group\./)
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
      check(`board with a focus: no horizontal overflow (${w}px, ${scheme})`, await noOverflow(p))
      check(`board with a focus: every button and select is at least 44px (${w}px, ${scheme})`, await p.$$eval('.lb button, .lb select', (els) => els.filter((e) => e.offsetParent).every((e) => e.getBoundingClientRect().height >= 43.5)))
      check(`ranking segments fit on one row without clipping (${w}px, ${scheme})`, await p.$$eval('.lb-controls .lb-seg button', (bs) => bs.length === 3 && bs.every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= window.innerWidth)))
      await click(p, 'Focus', '.lb-seg button')
      await waitFor(p, () => document.querySelector('.lb-table caption')?.textContent.startsWith('Focus XP'))
      check(`focus board: no horizontal overflow and the table fits its box (${w}px, ${scheme})`, (await noOverflow(p)) && (await p.evaluate(() => { const e = document.querySelector('.lb-table-wrap'); return e.scrollWidth <= e.clientWidth + 1 })))
      await snap(p, `focus-board-${scheme}-${w}`)
      await p.close(); await lctx.close()

      const actx = await env.browser.createBrowserContext()
      const a = await newPage(actx, { tag: TAG, width: w, scheme })
      await open(a, { role: 'admin', ownClass: true })
      await joinClass(a)
      await openAdmin(a)
      await openTool(a, 'lessons', 'Weekly lessons')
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

/** Group admins: a per-group role independent of the global admin role; the group dropdown; layout. */
export async function boardGroupAdmins() {
  console.log('\n== Friends: group admins (per-group role, group dropdown, member rows) ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length
  const goFriends = async (p) => {
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
    await tab(p, 'Friends')
    await p.waitForSelector('section.lb #lb-step-h')
  }

  // ---- a plain user who is a group admin of one group: sees the tools for that group only, cannot create groups ----------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', groupAdmin: true, joined: true })
    await goFriends(p)
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    await waitText(p, /Admin tools/)
    const t = (await lbText(p)) ?? ''
    check('group admin (plain user): Admin tools for their group, but no way to create a group', /Admin tools/.test(t) && /Class 3B/.test(t) && !/Create a group/.test(t) && !(await p.$('#lb-create-help')), t)
    check('group admin: asks /api/admin/groups for their groups (allowed for group admins)', f.calls.some((c) => c.path === '/api/admin/groups'))
    await openAdmin(p); await openTool(p, 'members', 'Members')
    await waitText(p, /Calm Panda/)
    await memberRow(p, 'Calm Panda')
    await click(p, 'Make admin', '.lb-m-panel button')
    await waitFor(p, () => /Admin/.test(document.querySelector('.lb-members-list')?.innerText ?? ''))
    check('group admin can make another member of that group an admin', f.calls.some((c) => c.path.endsWith('/role') && c.body.role === 'admin'))
    check('group admin cannot change the owner: the owner row has no actions', !(await p.$$eval('.lb-m-row', (bs) => bs.some((b) => /Owner/.test(b.textContent)))))
    await p.close()
  }

  // ---- a group admin renames a member (custom names on) -------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', groupAdmin: true, joined: true, customNames: true })
    await goFriends(p)
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    await waitText(p, /Admin tools/)
    await openAdmin(p); await openTool(p, 'members', 'Members')
    await waitText(p, /Calm Panda/)
    await memberRow(p, 'Calm Panda')
    check('rename: the expanded row offers Rename (44px) before Make admin', await p.$$eval('.lb-m-panel button', (bs) => bs[0].textContent === 'Rename' && bs.every((b) => b.getBoundingClientRect().height >= 43.5)))
    await click(p, 'Rename', '.lb-m-panel button')
    await p.waitForSelector('.lb-rename input')
    const open1 = await p.evaluate(() => {
      const i = document.querySelector('.lb-rename input'); const l = document.querySelector(`label[for="${i.id}"]`)
      const r = document.querySelector('.lb-m-panel button[aria-expanded]')
      return { value: i.value, focused: document.activeElement === i, label: l?.textContent, described: !!document.getElementById(i.getAttribute('aria-describedby')), h: i.getBoundingClientRect().height, expanded: r?.getAttribute('aria-expanded'), btns: [...document.querySelectorAll('.lb-rename button')].map((b) => [b.textContent, b.getBoundingClientRect().height >= 43.5]) }
    })
    check('rename: input prefilled with the current nickname, focused, labelled with the emoji, described, 44px', open1.value === 'Calm Panda' && open1.focused && /New nickname/.test(open1.label) && /🐼|🦊|\p{Extended_Pictographic}/u.test(open1.label) && open1.described && open1.h >= 43.5 && open1.expanded === 'true', JSON.stringify(open1))
    check('rename: Save and Cancel, both 44px', JSON.stringify(open1.btns) === JSON.stringify([['Save', true], ['Cancel', true]]), JSON.stringify(open1.btns))
    await click(p, 'Cancel', '.lb-rename button')
    check('rename Cancel: form gone, nothing sent, focus back on Rename', !(await p.$('.lb-rename')) && !f.calls.some((c) => c.path.endsWith('/nickname')) && (await focusedId(p)).startsWith('lb-mact-rename-'))
    await click(p, 'Rename', '.lb-m-panel button')
    await p.waitForSelector('.lb-rename input')
    await p.$eval('.lb-rename input', (i) => { i.focus(); i.select() })
    await p.type('.lb-rename input', 'f u c k')
    check('rename: a blocked name shows calm live text, aria-invalid, Save disabled', await p.evaluate(() => { const i = document.querySelector('.lb-rename input'); return i.getAttribute('aria-invalid') === 'true' && /different name/.test(document.getElementById(i.getAttribute('aria-describedby')).textContent) && document.querySelector('.lb-rename button[type=submit]').disabled }))
    await p.$eval('.lb-rename input', (i) => { i.focus(); i.select() })
    await p.type('.lb-rename input', 'Admin Ben')
    await click(p, 'Save', '.lb-rename button')
    await waitText(p, /nickname cannot be used/)
    check('rename: a server refusal keeps the form and the text, says so calmly, focus in the input', (await p.evaluate(() => document.activeElement === document.querySelector('.lb-rename input') && document.querySelector('.lb-rename input').value === 'Admin Ben')) && !!(await p.$('.lb-rename .lb-error')))
    await p.$eval('.lb-rename input', (i) => { i.focus(); i.select() })
    await p.type('.lb-rename input', '  Blue   Heron ')
    await click(p, 'Save', '.lb-rename button')
    await waitFor(p, () => /Blue Heron/.test(document.querySelector('.lb-members-list')?.innerText ?? ''))
    const put = f.calls.filter((c) => c.path.endsWith(`/members/${key(f.groups[0].id, 'Calm Panda')}/nickname`)).pop()
    check('rename Save: PUT {nickname:"Blue Heron"} (cleaned) with X-TCT; the list shows it, the old name is gone', put?.m === 'PUT' && put.body.nickname === 'Blue Heron' && put.tct === '1' && !/Calm Panda/.test(await p.$eval('.lb-members-list', (e) => e.innerText)), JSON.stringify(put))
    check('rename Save: form closes, row collapses and focus is back on the row; the change is announced', !(await p.$('.lb-rename')) && (await focusedId(p)).startsWith('lb-mrow-') && /Calm Panda is now called Blue Heron/.test(await p.$eval('.lb-notice[role=status]', (e) => e.textContent).catch(() => '')))
    await p.close()
  }
  {
    // custom names off: no Rename anywhere
    const p = await newPage(ctx, { tag: TAG })
    await open(p, { role: 'user', groupAdmin: true, joined: true })
    await goFriends(p)
    await waitText(p, /Admin tools/)
    await openAdmin(p); await openTool(p, 'members', 'Members')
    await waitText(p, /Calm Panda/)
    await memberRow(p, 'Calm Panda')
    check('custom names off: the member panel has no Rename', !(await p.$$eval('.lb-m-panel button', (bs) => bs.some((b) => b.textContent === 'Rename'))))
    await p.close()
  }
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext()
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      await open(p, { role: 'user', groupAdmin: true, joined: true, customNames: true })
      await goFriends(p)
      await waitText(p, /Admin tools/)
      await openAdmin(p); await openTool(p, 'members', 'Members')
      await waitText(p, /Calm Panda/)
      await memberRow(p, 'Calm Panda')
      await click(p, 'Rename', '.lb-m-panel button')
      await p.waitForSelector('.lb-rename input')
      await p.type('.lb-rename input', ' with extra words to trigger the problem text')
      await wait(200)
      check(`rename form (with problem text) fits, 44px controls, inside the viewport (${w}px, ${scheme})`, await noOverflow(p) && await p.$$eval('.lb-rename input, .lb-rename button', (els) => els.every((e) => { const r = e.getBoundingClientRect(); return r.height >= 43.5 && r.left >= 0 && r.right <= window.innerWidth + 0.5 })))
      await snap(p, `admin-rename-${scheme}-${w}`)
      await lctx.close()
    }
  }

  // ---- "Join with a code" with custom names on: choose the nickname from the start ------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext()
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      const f = await open(p, { role: 'user', customNames: true })
      await goFriends(p)
      await waitText(p, /Find your group/)
      const st = await p.evaluate(() => {
        const i = document.querySelector('#lb-join-nick'); const l = document.querySelector('label[for="lb-join-nick"]')
        return { value: i?.value, label: l?.textContent, h: i?.getBoundingClientRect().height, notice: document.querySelector('.lb-join-notice')?.textContent.trim() }
      })
      check(`join form (${w}px, ${scheme}): "Your nickname" with the emoji, empty (nothing made up), 44px, notice kept`, st.value === '' && /Your nickname/.test(st.label) && /🦦/.test(st.label) && st.h >= 43.5 && st.notice === NOTICE_JOIN, JSON.stringify(st))
      await p.type('.lb-code', 'abcd2345')
      await p.$eval('#lb-join-nick', (i) => { i.focus(); i.select() })
      await p.type('#lb-join-nick', 'a')
      check(`join form (${w}px, ${scheme}): an invalid nickname disables Join group and says why`, await p.evaluate(() => [...document.querySelectorAll('.lb button')].find((b) => b.textContent.startsWith('Join group')).disabled && /at least 2/.test(document.getElementById('lb-join-nick-help').textContent)))
      await p.click('.lb-form .lb-avatar-toggle')
      await p.waitForSelector('.lb-form [role=radiogroup]')
      check(`join form (${w}px, ${scheme}): no overflow, controls inside the viewport (emoji grid open)`, await noOverflow(p) && await p.$$eval('.lb-form input, .lb-form button', (els) => els.every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 0.5 && r.height >= 43.5 })))
      await snap(p, `join-nick-${scheme}-${w}`)
      if (w === 390 && scheme === 'light') {
        await p.$eval('#lb-join-nick', (i) => { i.focus(); i.select() })
        await p.type('#lb-join-nick', 'Admin Joe')
        await click(p, 'Join group')
        await waitText(p, /nickname cannot be used/)
        check('join form: a nickname the server refuses means nothing is joined; the code and text stay', f.groups.length === 0 && (await p.$eval('#lb-join-nick', (i) => i.value)) === 'Admin Joe' && (await p.$eval('.lb-code', (i) => i.value)) === 'ABCD 2345')
        await p.$eval('#lb-join-nick', (i) => { i.focus(); i.select() })
        await p.type('#lb-join-nick', 'Lucky Ann')
        await p.click('.lb-form [role=radio][aria-label=tiger]')
        await click(p, 'Join group')
        await p.waitForSelector('table.lb-table', { timeout: 6000 })
        const join = f.calls.filter((c) => c.path === '/api/board/join').pop()
        check('join form: sends the code and the chosen nickname with X-TCT, and the profile has it', join.body.code === 'ABCD2345' && join.body.nickname === 'Lucky Ann' && join.body.avatar === '🐯' && join.tct === '1' && f.profile.custom === 'Lucky Ann', JSON.stringify(join.body))
      }
      await lctx.close()
    }
  }

  // ---- a plain member sees no admin tools ----------------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', joined: true })
    await goFriends(p)
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    check('plain member: no Admin tools and no admin request', !(await p.$('.lb-manage')) && !f.calls.some((c) => c.path === '/api/admin/groups'))
    await p.close()
  }

  // ---- administering more than one group: a dropdown instead of stacking ------------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext()
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      const f = await open(p, { role: 'super', joined: true })
      await goFriends(p)
      await p.waitForSelector('table.lb-table', { timeout: 6000 })
      await waitText(p, /Admin tools/)
      await openAdmin(p)
      await p.waitForSelector('.lb-page .lb-select select')
      const opts = await p.$$eval('.lb-page .lb-select select option', (o) => o.map((x) => x.textContent))
      check(`two administered groups: one dropdown on the Admin tools page lists both (${w}px, ${scheme})`, opts.length === 2 && opts.some((x) => /Class 3B/.test(x)) && opts.some((x) => /Class 9Z/.test(x)), JSON.stringify(opts))
      check(`two administered groups: tools are not stacked, a single set of rows (${w}px, ${scheme})`, (await p.$$('.lb-admin-rows')).length === 1)
      const before = await p.$eval('.lb-admin-rows', (e) => e.innerText)
      await p.select('.lb-page .lb-select select', 'g-someone-else')
      await waitFor(p, () => /7 of 60 places used/.test(document.querySelector('.lb-admin-rows')?.innerText ?? ''))
      check(`the dropdown switches the tools to the other group (${w}px, ${scheme})`, /15 of 60 places used/.test(before) && /7 of 60 places used/.test(await p.$eval('.lb-admin-rows', (e) => e.innerText)))
      await p.select('.lb-page .lb-select select', f.groups[0].id)
      await waitFor(p, () => /15 of 60 places used/.test(document.querySelector('.lb-admin-rows')?.innerText ?? ''))
      await openTool(p, 'members', 'Members')
      await waitText(p, /Calm Panda/)
      await memberRow(p, 'Calm Panda')
      check(`expanded member row fits, panel inside the viewport, 44px controls (${w}px, ${scheme})`, await noOverflow(p) && await p.$$eval('.lb-m-row, .lb-m-panel button, .lb-manage select, .lb-manage .buttons button', (els) => els.filter((e) => e.offsetParent).every((e) => { const r = e.getBoundingClientRect(); return r.height >= 43.5 && r.left >= 0 && r.right <= window.innerWidth + 0.5 })))
      await snap(p, `admin-members-${scheme}-${w}`)
      await lctx.close()
    }
  }

  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 4(00|01|03|04|29)/.test(errors[i])) errors.splice(i, 1)
  }
  check('group admin suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
  await ctx.close()
}

// ---------------------------------------------------------------------------------------------------------------------
// Teachers and admins: Friends looks like the learner tab (no "Your groups" block); the first-run steps are a "Getting started" card
// on the Admin tools page. Ticks as steps are done, Hide this, a running group, learners unchanged, layout (320/390, light/dark).
// ---------------------------------------------------------------------------------------------------------------------

const stepsOf = (p) => p.$$eval('.lb-started .lb-chk-item', (lis) => lis.map((li) => ({ title: li.querySelector('h4')?.textContent, done: li.classList.contains('lb-chk-done'), current: li.getAttribute('aria-current') === 'step', text: li.innerText.replace(/\s+/g, ' ') })))
const progressOf = (p) => p.$eval('.lb-chk-progress', (e) => e.textContent).catch(() => '')
const sharedKey = (p) => p.evaluate(() => localStorage.getItem('tctrainer.teacher.shared'))

export async function boardTeacher() {
  console.log('\n== Friends: teacher/admin (no "Your groups" block; Getting started card in Admin tools; learner unchanged; layout) ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length
  let t

  // ---- an admin with no group: Friends is the learner tab plus an Admin tools row; the steps tick as they are really done ----
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin', customNames: true, newGroupEmpty: true })
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
    await tab(p, 'Friends')
    await waitText(p, /Find your group/)
    await p.waitForSelector('[data-admin-row=admin-tools]')
    t = await lbText(p)
    check('no group yet: Friends is the learner tab (Find your group, Join with a code, Create a group) with an Admin tools row; no "Your groups" block, no checklist, no group card', /^Find your group/.test(t ?? '') && /Join with a code/.test(t ?? '') && /Create a group/.test(t ?? '') && !/Your groups|steps done|Manage group/.test(t ?? '') && !(await p.$('.lb-chk, .lb-group-card, .lb-started')), t ?? '')
    const ho = await p.evaluate(headingOutline)
    check('Friends (admin): one h1, heading levels in order', ho.h1 === 1 && ho.jumps.length === 0, JSON.stringify(ho))
    await openAdmin(p)
    await p.waitForSelector('.lb-started')
    let st = await stepsOf(p)
    check('Admin tools: a "Getting started" card with an ordered list of 3 steps, none done, step 1 current', (await p.$('ol.lb-chk')) !== null && JSON.stringify(st.map((x) => x.title)) === JSON.stringify(['Create a group', 'Share the invite link', "Choose this week's lessons"]) && st.every((x) => !x.done) && JSON.stringify(st.map((x) => x.current)) === '[true,false,false]', JSON.stringify(st))
    check('progress is text in a polite live region: "0 of 3 steps done"', /0 of 3 steps done/.test(await progressOf(p)) && (await p.$eval('.lb-chk-progress', (e) => e.getAttribute('role') === 'status' && e.getAttribute('aria-live') === 'polite')))
    check('step 1 points at the Create a group form below the card; the page has that form', /Create a group below/.test(st[0].text) && !!(await p.$('.lb-page form.lb-form input')))
    const ho2 = await p.evaluate(headingOutline)
    check('Admin tools with the card: one h1, h2 page heading, h3 card, h4 steps, in order', ho2.h1 === 1 && ho2.jumps.length === 0 && ho2.levels.includes(4), JSON.stringify(ho2))
    await snap(p, 'started-light-390')

    // create from the Admin tools page
    await p.type('.lb-page form.lb-form input', 'Class 4A')
    await click(p, 'Create group', '.lb-page form button')
    await p.waitForSelector('.lb-code-panel', { timeout: 6000 })
    check('creating shows the invite link panel with its heading focused', (await focusedId(p)) === 'lb-code-h' && /Class 4A is ready/.test((await lbText(p)) ?? ''))
    check('creating alone does not count as sharing (nothing remembered yet)', (await sharedKey(p)) === null)
    await click(p, 'Done', '.lb-code-panel button')
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    const clubId = f.groups.find((g) => g.name === 'Class 4A').id
    await openAdmin(p)
    await waitFor(p, () => /1 of 3 steps done/.test(document.querySelector('.lb-chk-progress')?.textContent ?? ''))
    st = await stepsOf(p)
    check('after creating: step 1 is Done with the group name in words, step 2 is the current step', st[0].done && /Done: Class 4A/.test(st[0].text) && !st[1].done && st[1].current && !st[2].done && !st[2].current, JSON.stringify(st))
    await snap(p, 'started-step2-light-390')

    // step 2: Share the invite link opens the Invite link and code page directly; copying it ticks the step
    await click(p, 'Share invite link', '.lb-started button')
    await p.waitForSelector('.lb-page .lb-code-panel .lb-link', { timeout: 6000 })
    check('Share invite link (step 2) opens the Invite link and code page directly and shows the current link from the admin-only endpoint', f.calls.some((c) => c.m === 'GET' && c.path === `/api/board/groups/${clubId}/invite`) && /Invite link and code/.test(await p.$eval('#lb-admin-sub-h', (e) => e.textContent)) && /Class 4A/.test((await lbText(p)) ?? ''))
    await click(p, 'Back to Admin tools', '.lb-page > button')
    await p.waitForSelector('.lb-started')
    check('only looking at the link does not tick step 2', !(await stepsOf(p))[1].done && (await sharedKey(p)) === null)
    await click(p, 'Share invite link', '.lb-started button')
    await p.waitForSelector('.lb-code-panel', { timeout: 6000 })
    await p.evaluate(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (x) => { window.__copied = x } }, configurable: true }) })
    await click(p, 'Copy invite link', '.lb-code-panel button')
    await waitFor(p, () => !!window.__copied)
    check('Copy invite link remembers the group on this device (tctrainer.teacher.shared)', JSON.stringify(JSON.parse(await sharedKey(p))) === JSON.stringify([clubId]))
    await click(p, 'Back to Admin tools', '.lb-page > button')
    await waitFor(p, () => /2 of 3 steps done/.test(document.querySelector('.lb-chk-progress')?.textContent ?? ''))
    st = await stepsOf(p)
    check('after sharing: steps 1 and 2 are Done, step 3 is the current step', st[0].done && st[1].done && /Done/.test(st[1].text) && !st[2].done && st[2].current, JSON.stringify(st))

    // step 3: Choose lessons opens Weekly lessons directly
    await click(p, 'Choose lessons', '.lb-started button')
    await waitFor(p, () => document.querySelector('#lb-admin-sub-h')?.textContent === 'Weekly lessons')
    check('Choose lessons opens the Weekly lessons page directly, its heading focused and in view', (await focusedId(p)) === 'lb-admin-sub-h' && await p.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.top >= -1 && r.top < window.innerHeight }))
    await p.waitForSelector('.lb-focus-admin .lb-check')
    await p.evaluate(() => document.querySelector('.lb-focus-admin > .lb-check input').click())
    await p.waitForSelector('.lb-focus-admin .lb-pick')
    await p.select('.lb-focus-admin .lb-select select', '2')
    await clickLesson(p, 3)
    await click(p, 'Save lessons', '.lb-focus-admin button')
    await waitText(p, /Lessons saved\. Class 4A will see this lesson this week\./)
    await click(p, 'Back to Admin tools', '.lb-page > button')
    await waitFor(p, () => !document.querySelector('.lb-started'))
    check('after saving lessons the card is complete and goes away; the tools stay', !(await p.$('.lb-started')) && !!(await p.$('[data-admin-row=members]')))
    await snap(p, 'started-done-light-390')
    // a reload keeps it all (data comes from the server and this device's remembered flag)
    await p.reload({ waitUntil: 'networkidle0' })
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
    await tab(p, 'Friends')
    await p.waitForSelector('[data-admin-row=admin-tools]', { timeout: 6000 })
    await openAdmin(p)
    await p.waitForSelector('[data-admin-row=members]')
    check('after a reload: no Getting started card', !(await p.$('.lb-started')))
    await p.close()
  }

  // ---- "Hide this" ---------------------------------------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    await open(p, { role: 'admin', ownClass: true, joined: true })
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
    await tab(p, 'Friends')
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    await openAdmin(p)
    await p.waitForSelector('.lb-started', { timeout: 6000 })
    // The fake class has other members, so the invite link has plainly been shared; lessons are not chosen yet: 2 of 3.
    const st = await stepsOf(p)
    check('a group that already has members counts as shared: 2 of 3 steps done (lessons not chosen)', st[0].done && st[1].done && !st[2].done && /2 of 3 steps done/.test(await progressOf(p)), JSON.stringify(st))
    await click(p, 'Hide this', '.lb-started button')
    await waitFor(p, () => !document.querySelector('.lb-started'))
    check('Hide this removes the card and keeps focus on the page heading', (await focusedId(p)) === 'lb-admin-h')
    await p.reload({ waitUntil: 'networkidle0' })
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
    await tab(p, 'Friends')
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    await openAdmin(p)
    await p.waitForSelector('[data-admin-row=members]')
    check('after a reload the card stays hidden', !(await p.$('.lb-started')) && (await p.evaluate(() => localStorage.getItem('tctrainer.teacher.hidden'))) === '1')
    await p.close()
  }

  // ---- layout, both states, 320/390, light/dark ------------------------------------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      // running group: the learner layout (heading, board) then the Admin tools row
      {
        const lctx = await env.browser.createBrowserContext()
        const p = await newPage(lctx, { tag: TAG, width: w, scheme })
        await open(p, { role: 'admin', ownClass: true, joined: true, focus: ['2-3', '2-4'] })
        await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
        await tab(p, 'Friends')
        await p.waitForSelector('table.lb-table', { timeout: 6000 })
        await p.waitForSelector('.lb-manage [data-admin-row=admin-tools]', { timeout: 6000 })
        const order = await p.evaluate(() => { const y = (s) => document.querySelector(s)?.getBoundingClientRect().top ?? -1; return [y('#lb-step-h'), y('table.lb-table'), y('.lb-manage')] })
        check(`running group (${w}px, ${scheme}): the group heading, the board, then the Admin tools row, in that order; no group card, no checklist`, order.every((y, i) => i === 0 || y > order[i - 1]) && !(await p.$('.lb-chk, .lb-group-card')), JSON.stringify(order))
        check(`running group (${w}px, ${scheme}): no horizontal overflow`, await noOverflow(p))
        check(`running group (${w}px, ${scheme}): every control is at least 44px and inside the viewport`, await p.$$eval('.lb button, .lb select, .lb input:not([type=radio]):not([type=checkbox])', (els) => els.filter((e) => e.offsetParent).every((e) => { const r = e.getBoundingClientRect(); return r.height >= 43.5 && r.left >= 0 && r.right <= window.innerWidth + 0.5 })))
        const ho = await p.evaluate(headingOutline)
        check(`running group (${w}px, ${scheme}): heading levels in order, one h1`, ho.h1 === 1 && ho.jumps.length === 0, JSON.stringify(ho))
        await snap(p, `teacher-active-${scheme}-${w}`)
        await p.close(); await lctx.close()
      }
      // first run: the Getting started card on the Admin tools page
      {
        const lctx = await env.browser.createBrowserContext()
        const p = await newPage(lctx, { tag: TAG, width: w, scheme })
        await open(p, { role: 'admin' })
        await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
        await tab(p, 'Friends')
        await p.waitForSelector('[data-admin-row=admin-tools]', { timeout: 6000 })
        await openAdmin(p)
        await p.waitForSelector('.lb-started .lb-chk-item', { timeout: 6000 })
        check(`first run (${w}px, ${scheme}): no horizontal overflow`, await noOverflow(p))
        check(`first run (${w}px, ${scheme}): every control is at least 44px and inside the viewport`, await p.$$eval('.lb button, .lb input', (els) => els.filter((e) => e.offsetParent).every((e) => { const r = e.getBoundingClientRect(); return r.height >= 43.5 && r.left >= 0 && r.right <= window.innerWidth + 0.5 })))
        const ho = await p.evaluate(headingOutline)
        check(`first run (${w}px, ${scheme}): heading levels in order, one h1`, ho.h1 === 1 && ho.jumps.length === 0, JSON.stringify(ho))
        await snap(p, `teacher-first-${scheme}-${w}`)
        await p.close(); await lctx.close()
      }
    }
  }

  // ---- learners keep today's tab ------------------------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user' })
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
    await tab(p, 'Friends')
    await waitText(p, /Find your group/)
    t = await lbText(p)
    check('learner: "Find your group" with Join with a code; no checklist, no Admin tools, no admin request', /Join with a code/.test(t ?? '') && !/Your groups|steps done|Share the invite link|Manage group/.test(t ?? '') && !(await p.$('.lb-chk, .lb-group-card, .lb-manage, .lb-started')) && !f.calls.some((c) => c.path === '/api/admin/groups'), t ?? '')
    await p.close()
  }

  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: (the server responded with a status of 4(00|01|03|04|29)|net::ERR_INTERNET_DISCONNECTED)/.test(errors[i])) errors.splice(i, 1)
  }
  check('teacher view suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
  await ctx.close()
}

// ---------------------------------------------------------------------------------------------------------------------
// Admin tools and Super admin tools as their own pages: rows, nested Back, auto-loading Members (loading, error, retry), Escape,
// tab taps, the owner's list of everyone (search, sort, pages, detail), layout at 320/390 in light and dark.
// ---------------------------------------------------------------------------------------------------------------------

const goFriendsTab = async (p) => {
  await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === 'Friends'))
  await tab(p, 'Friends')
  await p.waitForSelector('table.lb-table', { timeout: 8000 })
}
const histLevel = (p) => p.evaluate(() => Number(history.state?.tctFriendsNav) || 0)
const adminCalled = (f, suffix) => f.calls.some((c) => c.path.endsWith(suffix) && c.path.startsWith('/api/board/groups/'))

export async function boardAdminPages() {
  console.log('\n== Friends: Admin tools and Super admin tools pages (rows, Back, auto-loading members, search, layout) ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length

  // ---- an admin: the row, nested Back, auto-load, deep rows ------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin', ownClass: true, joined: true })
    f.groups[0].members[0].underReview = true // the server's plausibility flag: information for admins only, nobody is hidden
    await goFriendsTab(p)
    await waitText(p, /Admin tools/)
    check('admin: Friends has an "Admin tools" row and no "Super admin tools" row', !!(await p.$('[data-admin-row=admin-tools]')) && !(await p.$('[data-admin-row=super-tools]')) && !/Super admin tools/.test((await lbText(p)) ?? ''))
    check('admin: the board screen has no member list, lessons editor or invite code, and no member/invite/focus admin call was made', !(await p.$('.lb-members-list, .lb-focus-admin, .lb-code-panel')) && !adminCalled(f, '/members') && !adminCalled(f, '/invite'))
    const h0 = await p.evaluate(() => history.length)
    await openAdmin(p)
    check('Admin tools opens one history entry', (await histLevel(p)) === 1 && (await p.evaluate(() => history.length)) === h0 + 1)
    check('the list page has "Back to Friends" first, an h2 heading and the group name', /Back to Friends/.test(await p.$eval('.lb-page > button', (b) => b.getAttribute('aria-label'))) && (await p.$eval('#lb-admin-h', (h) => h.tagName)) === 'H2' && /Class 3B/.test(await p.$eval('.lb-page', (e) => e.innerText)))
    await openTool(p, 'members', 'Members')
    check('a tool page opens a second history entry and shows "Back to Admin tools" and the group', (await histLevel(p)) === 2 && /Back to Admin tools/.test(await p.$eval('.lb-page > button', (b) => b.getAttribute('aria-label'))) && /Class 3B/.test(await p.$eval('.lb-page', (e) => e.innerText)))
    await waitFor(p, () => document.querySelectorAll('.lb-members-list li').length > 1)
    check('Members: the list is there with no button to press first; the live region announced the count', (await p.$$eval('.lb-members-list li', (l) => l.length)) === 15 && /15 members/.test(await p.$eval('.lb-members-page [role=status]', (e) => e.textContent)))
    check('a member whose score is under review is listed like everyone else; admins see a calm "Score under review" tag on exactly that row', (await p.$$eval('.lb-members-list .lb-tag', (t) => t.filter((x) => x.textContent === 'Score under review').length)) === 1 && !/hidden|flag/i.test(await p.$eval('.lb-members-page', (e) => e.innerText)))
    await click(p, 'Back to Admin tools', '.lb-page > button')
    await waitFor(p, () => !!document.querySelector('#lb-admin-h'))
    check('in-app Back from a tool: the list again, one history entry left, focus on the Members row', (await histLevel(p)) === 1 && (await p.evaluate(() => document.activeElement?.dataset?.adminRow)) === 'members')
    await p.keyboard.press('Escape')
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    check('Escape on the list returns to Friends; no history entry is left and focus is on the Friends heading', (await histLevel(p)) === 0 && (await focusedId(p)) === 'lb-step-h')

    // a slow load shows a loading state in a live region; a failure shows a calm message with Try again
    f.membersDelay = 700
    await openAdmin(p)
    await openRow(p, 'members')
    await waitFor(p, () => /Loading members/.test(document.querySelector('.lb-members-page [role=status]')?.textContent ?? ''))
    check('Members while loading: "Loading members..." in a polite live region and no list yet', !(await p.$('.lb-members-list')) && (await p.$eval('.lb-members-page [role=status]', (e) => e.getAttribute('aria-live'))) === 'polite')
    await waitFor(p, () => !!document.querySelector('.lb-members-list'))
    await toFriends(p)
    f.membersDelay = 0; f.membersFail = 1
    await openAdmin(p)
    await openRow(p, 'members')
    await waitFor(p, () => !!document.querySelector('.lb-members-page .lb-error'))
    const failText = await p.$eval('.lb-members-page', (e) => e.innerText)
    check('Members failing to load: one calm sentence, an alert, a Try again button (44px), no list', /Something went wrong/.test(failText) && !(await p.$('.lb-members-list')) && (await p.$eval('.lb-members-page .buttons button', (b) => b.textContent === 'Try again' && b.getBoundingClientRect().height >= 43.5)))
    await click(p, 'Try again', '.lb-members-page button')
    await waitFor(p, () => !!document.querySelector('.lb-members-list'))
    check('Try again loads the members and the error goes away', !(await p.$('.lb-members-page .lb-error')) && (await p.$$eval('.lb-members-list li', (l) => l.length)) === 15)
    // the browser's Back twice
    await p.goBack()
    await waitFor(p, () => !!document.querySelector('#lb-admin-h') && !document.querySelector('#lb-admin-sub-h'))
    await p.goBack()
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    check('browser Back twice: Members -> Admin tools -> Friends', (await histLevel(p)) === 0 && !(await p.$('.lb-page')))
    // a tab tap from a tool page returns to the board and leaves no stale history entries
    await openAdmin(p)
    await openRow(p, 'invite')
    await p.waitForSelector('.lb-code-panel')
    await tab(p, 'Friends')
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    check('tapping the Friends tab on a tool page returns to the board and pops both history entries', !(await p.$('.lb-page')) && (await histLevel(p)) === 0)
    await p.close()
  }

  // ---- owner: Super admin tools --------------------------------------------------------------------------------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'super', joined: true })
    await goFriendsTab(p)
    await waitText(p, /Super admin tools/)
    check('owner: Friends has both "Admin tools" and "Super admin tools"', !!(await p.$('[data-admin-row=admin-tools]')) && !!(await p.$('[data-admin-row=super-tools]')))
    check('owner: no list of people is fetched until Super admin tools opens', !f.calls.some((c) => c.path === '/api/admin/users'))
    check('owner: the Super admin tools tile on Friends sums up the whole set for screen readers', (await p.$eval('#lb-row-sum-super-tools', (e) => e.textContent)) === 'People, feedback, admins, invites and teacher requests' && (await p.$eval('[data-admin-row=super-tools]', (b) => b.getAttribute('aria-describedby'))) === 'lb-row-sum-super-tools')
    await openRow(p, 'super-tools')
    await p.waitForSelector('#lb-super-h', { timeout: 6000 })
    await waitFor(p, () => /1 unread/.test(document.querySelector('#lb-row-sum-feedback')?.textContent ?? ''))
    check('Super admin tools: a list page with focus on the heading, Back to Friends, the privacy note, one history entry', (await focusedId(p)) === 'lb-super-h' && /Back to Friends/.test(await p.$eval('.lb-page > button', (b) => b.getAttribute('aria-label'))) && /Only you can see this page/.test(await p.$eval('.lb-page', (e) => e.innerText)) && (await histLevel(p)) === 1)
    const superRows = await p.$$eval('.lb-page [data-admin-row]', (rs) => rs.map((r) => ({ id: r.dataset.adminRow, title: r.querySelector('.settings-row-title')?.textContent, sub: r.querySelector('.settings-row-sub')?.textContent, h: r.getBoundingClientRect().height, cls: r.className })))
    check('the list has four rows in order with summaries: People, Feedback ("1 unread"), Admins and teacher requests, Admin invites',
      JSON.stringify(superRows.map((r) => [r.id, r.title, r.sub])) === JSON.stringify([['people', 'People', 'Everyone who has registered, read-only'], ['feedback', 'Feedback', '1 unread'], ['admins', 'Admins and teacher requests', 'Who can manage groups, and requests for teacher access'], ['invites', 'Admin invites', 'One-time links that make someone an admin']]), JSON.stringify(superRows))
    check('the rows are settings-style rows like Admin tools, each at least 44px tall', superRows.every((r) => r.cls === 'settings-row' && r.h >= 43.5))
    check('the list page fetches no people and has no people list, inbox or admins section', !f.calls.some((c) => c.path === '/api/admin/users') && !(await p.$('.lb-people, .fb-inbox, .acct-admins')))
    await openRow(p, 'people')
    await waitFor(p, () => document.querySelector('#lb-super-sub-h')?.textContent === 'People')
    await waitFor(p, () => document.querySelectorAll('.lb-people > li').length === 50)
    check('People: its own page with focus on the heading, Back to Super admin tools, a second history entry', (await focusedId(p)) === 'lb-super-sub-h' && /Back to Super admin tools/.test(await p.$eval('.lb-page > button', (b) => b.getAttribute('aria-label'))) && (await histLevel(p)) === 2)
    check('People: no feedback inbox on this page', !(await p.$('.fb-inbox')))
    check('it lists 50 people on page 1 with their full email and says "Showing 1 to 50 of 61 people."', /Showing 1 to 50 of 61 people\./.test(await p.$eval('.lb-super-status', (e) => e.textContent)) && /di\.solo@example\.com/.test(await p.$eval('.lb-people', (e) => e.innerText)))
    const first = f.calls.find((c) => c.path === '/api/admin/users')
    check('the request is GET /api/admin/users?sort=newest&page=1 (no search text) and nothing is written', first?.m === 'GET' && first.query.sort === 'newest' && first.query.page === '1' && first.query.query === undefined && !f.calls.some((c) => c.m !== 'GET' && c.path.startsWith('/api/admin')), JSON.stringify(first?.query))
    check('Previous page is disabled on page 1 and "Page 1 of 2" is text', await p.$eval('.lb-pager button', (b) => b.disabled) && /Page 1 of 2/.test(await p.$eval('.lb-pager', (e) => e.innerText)))
    await p.evaluate(() => [...document.querySelectorAll('.lb-person')].find((b) => /Cy Flagged/.test(b.textContent))?.click())
    await waitFor(p, () => !!document.querySelector('.lb-person-detail'))
    const det = await p.$eval('.lb-person-detail', (e) => e.innerText.replace(/\s+/g, ' '))
    check('detail panel: nickname, full email, registered and age, last active, devices, role, groups with member count and board standing', /Cy Flagged/.test(det) && /cy\.flagged@example\.com/.test(det) && /Registered/.test(det) && /20 days ago/.test(det) && /Devices signed in 3/.test(det) && /Role User/.test(det) && /Class 3B/.test(det) && /15 members/.test(det) && /under review/.test(det), det)
    check('the row is a button with aria-expanded=true controlling the panel', await p.$eval('.lb-person[aria-expanded=true]', (b) => b.getAttribute('aria-controls') === document.querySelector('.lb-person-detail').id))
    await p.evaluate(() => [...document.querySelectorAll('.lb-person')].find((b) => /Ben Learner/.test(b.textContent))?.click())
    await waitFor(p, () => /Ben Learner/.test(document.querySelector('.lb-person-detail')?.innerText ?? ''))
    const det2 = await p.$eval('.lb-person-detail', (e) => e.innerText.replace(/\s+/g, ' '))
    check('another person: two groups, one "0 XP this week (no score yet)" and one "On the board"', /Class 3B/.test(det2) && /Study Club/.test(det2) && /0 XP this week/.test(det2) && /On the board/.test(det2), det2)
    await click(p, 'Next page', '.lb-pager button')
    await waitFor(p, () => document.querySelectorAll('.lb-people > li').length === 11)
    check('Next page: the second page holds the other 11 people and the request says page=2', /Showing 51 to 61 of 61 people\./.test(await p.$eval('.lb-super-status', (e) => e.textContent)) && f.calls.filter((c) => c.path === '/api/admin/users').pop().query.page === '2' && (await p.$$eval('.lb-pager button', (bs) => bs[1].disabled)))
    await p.type('.lb-super-controls input[type=search]', 'flagged')
    await waitFor(p, () => document.querySelectorAll('.lb-people > li').length === 1)
    const sq = f.calls.filter((c) => c.path === '/api/admin/users').pop()
    check('search by nickname or email: one match, back on page 1, the request carries query=flagged', /Cy Flagged/.test(await p.$eval('.lb-people', (e) => e.innerText)) && sq.query.query === 'flagged' && sq.query.page === '1' && /Showing 1 to 1 of 1 people\./.test(await p.$eval('.lb-super-status', (e) => e.textContent)))
    await p.$eval('.lb-super-controls input[type=search]', (i) => { i.focus(); i.select() })
    await p.type('.lb-super-controls input[type=search]', 'nobody-like-this')
    await waitFor(p, () => /Nobody matches/.test(document.querySelector('.lb-super-status')?.textContent ?? ''))
    check('no match: a calm line in the live region, no list, no pager', !(await p.$('.lb-people')) && !(await p.$('.lb-pager')))
    await p.$eval('.lb-super-controls input[type=search]', (i) => { i.focus(); i.select() })
    await p.keyboard.press('Backspace')
    await waitFor(p, () => document.querySelectorAll('.lb-people > li').length === 50)
    await p.select('.lb-super-controls select', 'active')
    await waitFor(p, () => /ana\.teacher/.test(document.querySelector('.lb-people > li')?.innerText ?? ''))
    const sa = f.calls.filter((c) => c.path === '/api/admin/users').pop()
    check('sort by Last active asks the server (sort=active, page 1) and the most recently active person is first', sa.query.sort === 'active' && sa.query.page === '1')
    f.usersFail = 1
    await p.select('.lb-super-controls select', 'newest')
    await waitFor(p, () => !!document.querySelector('.lb-page .lb-error'))
    check('a failed load says so calmly, with a Try again button', /Couldn't load|Something went wrong/.test(await p.$eval('.lb-page', (e) => e.innerText)))
    await click(p, 'Try again', '.lb-page button')
    await waitFor(p, () => document.querySelectorAll('.lb-people > li').length === 50 && !document.querySelector('.lb-page .lb-error'))
    check('Try again recovers and the list is back', (await p.$$eval('.lb-people > li', (l) => l.length)) === 50)
    await p.goBack()
    await waitFor(p, () => !!document.querySelector('#lb-super-h') && !document.querySelector('#lb-super-sub-h'))
    check('browser Back from People: the Super admin tools list, one history entry, focus on the People row', (await histLevel(p)) === 1 && (await p.evaluate(() => document.activeElement?.dataset?.adminRow)) === 'people')

    // Feedback: the inbox shows straight away (no "Show feedback" button); Escape goes back to the list
    await openRow(p, 'feedback')
    await waitFor(p, () => document.querySelector('#lb-super-sub-h')?.textContent === 'Feedback')
    await waitFor(p, () => document.querySelectorAll('.fb-list > li').length === 2)
    check('Feedback: its own page with focus on the heading, Back to Super admin tools, a second history entry', (await focusedId(p)) === 'lb-super-sub-h' && /Back to Super admin tools/.test(await p.$eval('.lb-page > button', (b) => b.getAttribute('aria-label'))) && (await histLevel(p)) === 2)
    const fbText = await p.$eval('.lb-page', (e) => e.innerText)
    check('Feedback: the inbox is shown directly with its count, no Show/Hide feedback button, no people list', /2 in total, 1 unread\./.test(await p.$eval('.fb-inbox [role=status]', (e) => e.textContent)) && !/Show feedback|Hide feedback/.test(fbText) && /Please add more listening practice\./.test(fbText) && !(await p.$('.lb-people')), fbText)
    await p.keyboard.press('Escape')
    await waitFor(p, () => !!document.querySelector('#lb-super-h') && !document.querySelector('#lb-super-sub-h'))
    check('Escape on Feedback: back to the list, one history entry, focus on the Feedback row', (await histLevel(p)) === 1 && (await p.evaluate(() => document.activeElement?.dataset?.adminRow)) === 'feedback')

    // Admins and teacher requests: the owner's Admins section (with Teacher requests) on its own page; in-app Back
    await openRow(p, 'admins')
    await waitFor(p, () => document.querySelector('#lb-super-sub-h')?.textContent === 'Admins and teacher requests')
    await waitFor(p, () => !!document.querySelector('.lb-page .acct-admins .acct-devices') && !!document.querySelector('.lb-page .acct-requests p.note'))
    check('Admins and teacher requests: its own page with focus on the heading, a second history entry, the Admins list, the add form and Teacher requests', (await focusedId(p)) === 'lb-super-sub-h' && (await histLevel(p)) === 2 && !!(await p.$('.lb-page .acct-admin-form input[type=email]')) && !!(await p.$('.lb-page .acct-requests')))
    const ah = await p.$$eval('.lb-page h2, .lb-page h3, .lb-page h4', (hs) => hs.map((h) => `${h.tagName} ${h.textContent.replace(/\s*[（(].*$/, '')}`))
    check('Admins and teacher requests: headings are h2 then h3 (Admins, Teacher requests), no level skipped', JSON.stringify(ah) === JSON.stringify(['H2 Admins and teacher requests', 'H3 Admins', 'H3 Teacher requests']), JSON.stringify(ah))
    await click(p, 'Back to Super admin tools', '.lb-page > button')
    await waitFor(p, () => !!document.querySelector('#lb-super-h') && !document.querySelector('#lb-super-sub-h'))
    check('in-app Back from Admins: the list, one history entry, focus on the Admins row', (await histLevel(p)) === 1 && (await p.evaluate(() => document.activeElement?.dataset?.adminRow)) === 'admins')
    await p.goBack()
    await p.waitForSelector('table.lb-table', { timeout: 6000 })
    check('browser Back from the Super admin tools list returns to Friends', !(await p.$('.lb-page')) && (await histLevel(p)) === 0)
    await p.close()
  }
  // an admin who is not the owner never gets the people list
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'admin', ownClass: true, joined: true })
    await goFriendsTab(p)
    await waitText(p, /Admin tools/)
    const status = await p.evaluate(async () => (await fetch('/api/admin/users')).status)
    check('an admin who is not the owner: the people list answers 403 and the app never asked for it', status === 403 && f.calls.filter((c) => c.path === '/api/admin/users').length === 1 && !(await p.$('[data-admin-row=super-tools]')))
    await p.close()
  }

  // ---- layout: 390 and 320, light and dark ---------------------------------------------------------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const lctx = await env.browser.createBrowserContext()
      const p = await newPage(lctx, { tag: TAG, width: w, scheme })
      await open(p, { role: 'super', joined: true, ownClass: true, customNames: true })
      await goFriendsTab(p)
      await waitText(p, /Super admin tools/)
      const fits = async (name) => {
        check(`${name} (${w}px, ${scheme}): no horizontal overflow`, await noOverflow(p))
        check(`${name} (${w}px, ${scheme}): every control is at least 44px tall and inside the viewport`, await p.$$eval('.lb button, .lb select, .lb input:not([type=radio]):not([type=checkbox])', (els) => els.filter((e) => e.offsetParent && !e.closest('.visually-hidden')).every((e) => { const r = e.getBoundingClientRect(); return r.height >= 43.5 && r.left >= -0.5 && r.right <= window.innerWidth + 0.5 })))
        const ho = await p.evaluate(headingOutline)
        check(`${name} (${w}px, ${scheme}): one h1 and heading levels in order`, ho.h1 === 1 && ho.jumps.length === 0, JSON.stringify(ho))
      }
      await fits('Friends with the admin rows')
      await openRow(p, 'admin-tools'); await p.waitForSelector('#lb-admin-h')
      await fits('Admin tools list')
      await snap(p, `admin-list-${scheme}-${w}`)
      await openTool(p, 'members', 'Members')
      await waitFor(p, () => document.querySelectorAll('.lb-members-list li').length > 1)
      await memberRow(p, 'Calm Panda')
      await fits('Members (a row expanded)')
      await snap(p, `admin-members-page-${scheme}-${w}`)
      await click(p, 'Back to Admin tools', '.lb-page > button')
      await openTool(p, 'invite', 'Invite link and code')
      await p.waitForSelector('.lb-code-panel')
      await fits('Invite link and code')
      await snap(p, `admin-invite-${scheme}-${w}`)
      await click(p, 'Back to Admin tools', '.lb-page > button')
      await openTool(p, 'lessons', 'Weekly lessons')
      await p.waitForSelector('.lb-focus-admin')
      await fits('Weekly lessons')
      await toFriends(p)
      await openRow(p, 'super-tools'); await p.waitForSelector('#lb-super-h')
      await waitFor(p, () => /unread/.test(document.querySelector('#lb-row-sum-feedback')?.textContent ?? ''))
      await fits('Super admin tools list')
      await snap(p, `super-list-${scheme}-${w}`)
      await openRow(p, 'feedback')
      await waitFor(p, () => document.querySelectorAll('.fb-list > li').length === 2)
      await fits('Super admin tools > Feedback')
      await click(p, 'Back to Super admin tools', '.lb-page > button'); await p.waitForSelector('#lb-super-h')
      await openRow(p, 'admins')
      await waitFor(p, () => !!document.querySelector('.lb-page .acct-admins .acct-devices') && !!document.querySelector('.lb-page .acct-requests p.note'))
      await fits('Super admin tools > Admins and teacher requests')
      await snap(p, `super-admins-${scheme}-${w}`)
      await click(p, 'Back to Super admin tools', '.lb-page > button'); await p.waitForSelector('#lb-super-h')
      await openRow(p, 'people')
      await waitFor(p, () => document.querySelectorAll('.lb-people > li').length === 50)
      await p.evaluate(() => [...document.querySelectorAll('.lb-person')].find((b) => /Ben Learner/.test(b.textContent))?.click())
      await waitFor(p, () => !!document.querySelector('.lb-person-detail'))
      await fits('Super admin tools (a person expanded)')
      check(`Super admin tools (${w}px, ${scheme}): long emails stay inside their rows`, await p.$$eval('.lb-person-mail, .lb-person-mail-full', (els) => els.filter((e) => e.offsetParent).every((e) => e.getBoundingClientRect().right <= window.innerWidth + 0.5)))
      await snap(p, `super-people-${scheme}-${w}`)
      await lctx.close()
    }
  }

  // ---- the Chinese interface (繁體中文) at 320px: no English left on any Friends, admin or super admin screen ------------------
  {
    const zctx = await env.browser.createBrowserContext()
    const p = await newPage(zctx, { tag: TAG, width: 320 })
    const f = await open(p, { role: 'super', joined: true, ownClass: true, customNames: true, focus: ['1-1', '1-2'], uiLang: 'zh-TW' })
    f.groups[0].members[0].reported = true
    const left = (sel) => p.evaluate(englishLeft, { sel, names: FAKE_NAMES })
    const zhCheck = async (name, sel = 'section.lb') => {
      const words = await left(sel)
      check(`中文 ${name}: no English interface text left`, words.length === 0, words.join(', '))
      check(`中文 ${name} (320px): no horizontal overflow`, await noOverflow(p))
    }
    const back = () => p.evaluate(() => document.querySelector('.lb-page > button.settings-back')?.click())
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === '朋友'))
    await p.evaluate(() => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === '朋友')?.click())
    await p.waitForSelector('table.lb-table', { timeout: 8000 })
    await waitFor(p, () => /更新時間/.test(document.querySelector('.lb-asof')?.textContent ?? ''))
    const zb = await p.evaluate(() => ({
      gear: document.querySelector('.lb-gear')?.textContent,
      views: [...document.querySelectorAll('.lb-seg button')].map((b) => b.textContent),
      head: [...document.querySelectorAll('table.lb-table thead th')].map((t) => t.textContent),
      you: document.querySelector('.lb-me .lb-you')?.textContent,
      days: document.querySelector('.lb-me td.lb-num:not(.lb-main)')?.textContent ?? document.querySelectorAll('.lb-me td.lb-num')[1]?.textContent,
      members: document.querySelector('.lb-members')?.textContent,
      asof: document.querySelector('.lb-asof')?.textContent?.trim(),
      refresh: document.querySelector('.lb-foot button')?.textContent,
      rows: [...document.querySelectorAll('[data-admin-row]')].map((r) => r.querySelector('.lb-tile-title')?.textContent + ' / ' + document.getElementById('lb-row-sum-' + r.dataset.adminRow)?.textContent),
    }))
    check('中文 board: 朋友設定, 每週 XP / 穩定學習 / 本週課程, 排名 學習者 XP 天數, （你）, "7 天中 N 天", "15 位成員", "更新時間：剛剛", 重新整理, the admin rows',
      zb.gear === '朋友設定' && JSON.stringify(zb.views) === '["每週 XP","穩定學習","本週課程"]' && JSON.stringify(zb.head.slice(0, 4)) === '["排名","學習者","XP","天數"]' && zb.you === '（你）' &&
      /^7 天中 \d 天$/.test(zb.days ?? '') && zb.members === '15 位成員' && zb.asof === '更新時間：剛剛' && zb.refresh === '重新整理' &&
      JSON.stringify(zb.rows) === '["管理工具 / 成員、每週課程和邀請連結","超級管理工具 / 使用者、意見回饋、管理員、邀請和老師權限申請"]', JSON.stringify(zb))
    await zhCheck('Friends board')
    await snap(p, 'zh-board-320')
    await p.evaluate(() => [...document.querySelectorAll('.lb-seg button')][2]?.click())
    await waitFor(p, () => /排行只計算/.test(document.querySelector('section.lb')?.innerText ?? '') && !!document.querySelector('table.lb-table'))
    await zhCheck('Focus view with its explainer')
    await p.evaluate(() => document.querySelector('.lb-gear')?.click())
    await p.waitForSelector('.lb-settings', { timeout: 6000 })
    await p.evaluate(() => document.querySelector('.lb-group button')?.click())
    await zhCheck('Friends settings (leave group confirmation open)')
    await snap(p, 'zh-settings-320')
    await p.evaluate(() => document.querySelector('.lb-settings .lb-gear')?.click())
    await p.waitForSelector('table.lb-table', { timeout: 6000 })

    await openAdmin(p)
    await zhCheck('Admin tools list', '.lb-page')
    await snap(p, 'zh-admin-list-320')
    await openRow(p, 'members')
    await waitFor(p, () => document.querySelectorAll('.lb-members-list li').length > 1)
    await memberRow(p, 'Calm Panda')
    await waitFor(p, () => !!document.querySelector('.lb-m-panel'))
    await p.evaluate(() => document.querySelector('.lb-m-panel button[id^="lb-mact-rename-"]')?.click())
    await waitFor(p, () => !!document.querySelector('.lb-rename'))
    check('中文 Members: places line, tags and the rename form are in Chinese', await p.evaluate(() => /已使用 15 \/ 60 個名額。/.test(document.querySelector('.lb-members-page')?.innerText ?? '') && [...document.querySelectorAll('.lb-tag')].some((t) => t.textContent === '被檢舉') && /新暱稱/.test(document.querySelector('.lb-rename')?.innerText ?? '')))
    await zhCheck('Members (a row expanded, renaming)', '.lb-page')
    await snap(p, 'zh-admin-members-320')
    await back()
    await p.waitForSelector('#lb-admin-h', { timeout: 6000 })
    await openRow(p, 'invite')
    await p.waitForSelector('.lb-code-panel', { timeout: 6000 })
    await p.evaluate(() => document.querySelector('[data-qr-toggle]')?.click())
    await waitFor(p, () => !!document.querySelector('.lb-qr-img') || /QR/.test(document.querySelector('.lb-qr [role=status]')?.textContent ?? ''))
    await p.evaluate(() => [...document.querySelectorAll('.lb-invite-page > .buttons button')].pop()?.click())
    await waitFor(p, () => !!document.querySelector('.lb-invite-page .lb-confirm'))
    await zhCheck('Invite link and code (QR code shown, rotate confirmation open)', '.lb-page')
    await snap(p, 'zh-admin-invite-320')
    await back()
    await p.waitForSelector('#lb-admin-h', { timeout: 6000 })
    await openRow(p, 'lessons')
    await waitFor(p, () => !!document.querySelector('.lb-focus-admin .lb-pick li'), undefined, 8000)
    check('中文 Weekly lessons: chips say 第 1 冊 · 第 1 課', await p.evaluate(() => [...document.querySelectorAll('.lb-chips li span')].some((s) => s.textContent === '第 1 冊 · 第 1 課')))
    await zhCheck('Weekly lessons', '.lb-page')
    await back()
    await p.waitForSelector('#lb-admin-h', { timeout: 6000 })
    await back()
    await p.waitForSelector('table.lb-table', { timeout: 6000 })

    await openRow(p, 'super-tools')
    await p.waitForSelector('#lb-super-h', { timeout: 6000 })
    await waitFor(p, () => /則未讀/.test(document.querySelector('#lb-row-sum-feedback')?.textContent ?? ''))
    const zr = await p.$$eval('.lb-page [data-admin-row]', (rs) => rs.map((r) => r.querySelector('.settings-row-title')?.textContent + ' / ' + r.querySelector('.settings-row-sub')?.textContent))
    check('中文 Super admin tools list: 使用者, 意見回饋 (1 則未讀), 管理員和老師權限申請, 管理員邀請, with Chinese summaries',
      JSON.stringify(zr) === '["使用者 / 所有註冊的人，唯讀","意見回饋 / 1 則未讀","管理員和老師權限申請 / 誰可以管理群組，以及老師權限的申請","管理員邀請 / 讓人成為管理員的一次性連結"]', JSON.stringify(zr))
    await zhCheck('Super admin tools list', '.lb-page')
    await snap(p, 'zh-super-list-320')
    await openRow(p, 'people')
    await waitFor(p, () => document.querySelectorAll('.lb-people > li').length === 50)
    await p.evaluate(() => [...document.querySelectorAll('.lb-person')].find((b) => /Ben Learner/.test(b.textContent))?.click())
    await waitFor(p, () => !!document.querySelector('.lb-person-detail'))
    const zs = await p.evaluate(() => ({ head: document.querySelector('#lb-super-sub-h')?.textContent, back: document.querySelector('.lb-page > button')?.getAttribute('aria-label'), status: document.querySelector('.lb-super-status')?.textContent, pager: document.querySelector('.lb-pager [aria-current=page]')?.textContent }))
    check('中文 People: heading 使用者, "返回超級管理工具", "顯示第 1 到 50 位，共 61 位。" and "第 1 頁，共 2 頁"', zs.head === '使用者' && zs.back === '返回超級管理工具' && zs.status === '顯示第 1 到 50 位，共 61 位。' && zs.pager === '第 1 頁，共 2 頁', JSON.stringify(zs))
    await zhCheck('Super admin tools > People (a person expanded)', '.lb-page')
    await snap(p, 'zh-super-320')
    await back()
    await p.waitForSelector('#lb-super-h', { timeout: 6000 })
    await openRow(p, 'feedback')
    await waitFor(p, () => document.querySelectorAll('.fb-list li').length === 2)
    const zf = await p.evaluate(() => ({ head: document.querySelector('#lb-super-sub-h')?.textContent, fb: document.querySelector('.fb-inbox [role=status]')?.textContent }))
    check('中文 Feedback: heading 意見回饋 and the inbox count "共 2 則，1 則未讀。"', zf.head === '意見回饋' && zf.fb === '共 2 則，1 則未讀。', JSON.stringify(zf))
    await zhCheck('Super admin tools > Feedback', '.lb-page')
    await back()
    await p.waitForSelector('#lb-super-h', { timeout: 6000 })
    await openRow(p, 'admins')
    await waitFor(p, () => !!document.querySelector('.lb-page .acct-admins .acct-devices') && !!document.querySelector('.lb-page .acct-requests p.note'))
    check('中文 Admins and teacher requests: heading 管理員和老師權限申請', (await p.$eval('#lb-super-sub-h', (h) => h.textContent)) === '管理員和老師權限申請')
    await zhCheck('Super admin tools > Admins and teacher requests', '.lb-page')
    await back()
    await p.waitForSelector('#lb-super-h', { timeout: 6000 })
    await back()
    await p.waitForSelector('table.lb-table', { timeout: 6000 })

    // Settings > Account: the owner's Admins section and teacher requests
    await p.evaluate(() => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === '設定')?.click())
    await p.waitForSelector('.settings-home', { timeout: 8000 })
    await p.evaluate(() => [...document.querySelectorAll('.settings-row')].find((r) => r.querySelector('.settings-row-title')?.textContent === '帳號')?.click())
    await p.waitForSelector('.acct-admins', { timeout: 8000 })
    await waitFor(p, () => !!document.querySelector('.acct-admins .acct-devices') && !!document.querySelector('.acct-requests p.note'))
    await zhCheck('Settings > Account: Admins and Teacher requests', '.acct-admins')
    await zctx.close()
  }

  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 4(00|01|03|04|29)|status of 500/.test(errors[i])) errors.splice(i, 1)
  }
  check('admin pages suite: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
  await ctx.close()
}

/** For lib/adminInvites.mjs (the admin invite links and the one-row admin tiles run against this same fake). */
export const boardHelpers = { open, click, waitFor, noOverflow, openRow, focusedId, snap, goFriendsTab, histLevel, TAG }
