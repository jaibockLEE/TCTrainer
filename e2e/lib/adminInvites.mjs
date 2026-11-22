// One-time admin invite links (Super admin tools > Admin invites; worker/routes/adminInvites.ts) and the one-row admin tiles on
// Friends, against the Friends fake server (board.mjs installFake). The fake keeps one list of invites shared by the owner's page
// and the learners' pages, so a link the owner makes can be opened elsewhere. Run by the `board` suite.
import { check, env, errors, newPage } from './harness.mjs'
import { FAKE_NAMES, boardHelpers as H, englishLeft } from './board.mjs'

const { open, click, waitFor, noOverflow, openRow, focusedId, snap, goFriendsTab, histLevel, TAG } = H
const DIALOG = '[data-testid=admin-invite-dialog]'

export async function boardAdminInvites() {
  console.log('\n== Friends: one-row admin tiles; one-time admin invite links (create once, list, revoke, redeem, reuse, signed out) ==')
  const ctx = await env.browser.createBrowserContext()
  const errors0 = errors.length
  const invites = []
  const dialog = (p) => p.$eval(DIALOG, (d) => ({ phase: d.dataset.phase, title: d.querySelector('h2')?.textContent, text: d.querySelector('#ai-text')?.textContent, modal: d.querySelector('[role=dialog]')?.getAttribute('aria-modal'), focusInside: d.contains(document.activeElement) })).catch(() => null)
  const press = (p, label) => click(p, label, `${DIALOG} button, .ai-note button, .lb-page button`)
  const phase = (p, want) => waitFor(p, (w) => document.querySelector('[data-testid=admin-invite-dialog]')?.dataset.phase === w, want, 8000)
  const tiles = (p) => p.$$eval('.lb-manage [data-admin-row]', (bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return { id: b.dataset.adminRow, name: b.textContent.trim(), top: Math.round(r.top), left: r.left, right: r.right, h: r.height, w: r.width } }))
  const stored = (p) => p.evaluate(() => sessionStorage.getItem('tctrainer.adminInvite'))

  // ---- the one-row layout: both tiles side by side at 390 and 320, light and dark --------------------------------------------
  for (const w of [390, 320]) {
    for (const scheme of ['light', 'dark']) {
      const p = await newPage(ctx, { tag: TAG, width: w, scheme })
      await open(p, { role: 'super', joined: true, ownClass: true })
      await goFriendsTab(p)
      await p.waitForSelector('[data-admin-row=super-tools]', { timeout: 8000 })
      const t = await tiles(p)
      const card = await p.$eval('.lb-manage', (e) => e.getBoundingClientRect().height)
      check(`one row (${w}px, ${scheme}): Admin tools and Super admin tools side by side, same top, equal widths, no overlap`, t.length === 2 && t[0].id === 'admin-tools' && t[1].id === 'super-tools' && Math.abs(t[0].top - t[1].top) <= 1 && t[0].right <= t[1].left && Math.abs(t[0].w - t[1].w) <= 1, JSON.stringify(t))
      check(`one row (${w}px, ${scheme}): each tile is at least 44px tall and the card is about one row tall (< 90px)`, t.every((x) => x.h >= 43.5 && x.h <= 70) && card < 90, JSON.stringify({ t, card }))
      const desc = await p.$eval('[data-admin-row=admin-tools]', (b) => document.getElementById(b.getAttribute('aria-describedby'))?.textContent)
      check(`one row (${w}px, ${scheme}): accessible names "Admin tools" / "Super admin tools", described by their summaries`, t[0]?.name === 'Admin tools' && t[1]?.name === 'Super admin tools' && desc === 'Members, weekly lessons and the invite link', desc)
      check(`one row (${w}px, ${scheme}): no horizontal overflow, tiles inside the viewport`, (await noOverflow(p)) && t.every((x) => x.left >= -0.5 && x.right <= w + 0.5))
      await p.keyboard.press('Tab') // keyboard focus, so :focus-visible applies
      const fs = await p.evaluate(() => { const b = document.querySelector('[data-admin-row=super-tools]'); b.focus(); const cs = getComputedStyle(b); return { outline: cs.outlineStyle, width: parseFloat(cs.outlineWidth) } })
      check(`one row (${w}px, ${scheme}): a focused tile shows a focus ring`, fs.outline !== 'none' && fs.width >= 2, JSON.stringify(fs))
      await snap(p, `admin-tiles-${scheme}-${w}`)
      await openRow(p, 'super-tools')
      await p.waitForSelector('#lb-super-h', { timeout: 6000 })
      check(`one row (${w}px, ${scheme}): the Super admin tools tile opens the same page with one history entry`, (await histLevel(p)) === 1)
      await p.close()
    }
  }
  {
    const p = await newPage(ctx, { tag: TAG, width: 320 })
    await open(p, { role: 'admin', ownClass: true, joined: true })
    await goFriendsTab(p)
    await p.waitForSelector('[data-admin-row=admin-tools]', { timeout: 8000 })
    const t = await tiles(p)
    const row = await p.$eval('.lb-tiles', (e) => e.getBoundingClientRect().width)
    check('admin (not the owner, 320px): a single Admin tools tile spanning the row, no Super admin tools', t.length === 1 && t[0].id === 'admin-tools' && Math.abs(t[0].w - row) <= 1, JSON.stringify({ t, row }))
    await p.close()
  }
  {
    const zctx = await env.browser.createBrowserContext() // the language setting stays in this context's storage
    const p = await newPage(zctx, { tag: TAG, width: 320 })
    await open(p, { role: 'super', joined: true, ownClass: true, uiLang: 'zh-TW', invites: [] })
    await waitFor(p, () => [...document.querySelectorAll('nav.tabs button')].some((b) => b.textContent === '朋友'))
    await p.evaluate(() => [...document.querySelectorAll('nav.tabs button')].find((b) => b.textContent === '朋友')?.click())
    await p.waitForSelector('[data-admin-row=super-tools]', { timeout: 8000 })
    const t = await tiles(p)
    check('中文 (320px): 管理工具 and 超級管理工具 side by side in one row', t.length === 2 && t[0].name === '管理工具' && t[1].name === '超級管理工具' && Math.abs(t[0].top - t[1].top) <= 1 && t.every((x) => x.h >= 43.5 && x.h <= 70), JSON.stringify(t))
    await snap(p, 'zh-admin-tiles-320')
    await openRow(p, 'super-tools'); await p.waitForSelector('#lb-super-h', { timeout: 6000 })
    await openRow(p, 'invites')
    await waitFor(p, () => document.querySelector('#lb-super-sub-h')?.textContent === '管理員邀請')
    await waitFor(p, () => /還沒有邀請/.test(document.querySelector('.ai-page')?.innerText ?? ''))
    await click(p, '建立邀請連結', '.lb-page button')
    await p.waitForSelector('.ai-fresh', { timeout: 6000 })
    await waitFor(p, () => document.querySelectorAll('.ai-item').length === 1)
    const words = await p.evaluate(englishLeft, { sel: '.lb-page', names: FAKE_NAMES })
    check('中文 Admin invites (a new link shown, one invite listed): no English interface text left', words.length === 0, words.join(', '))
    check('中文 Admin invites: 「任何拿到這個連結的人都可以成為管理員」 note, 「尚未使用」 status', /任何拿到這個連結的人都可以成為管理員/.test(await p.$eval('.ai-fresh', (e) => e.innerText)) && /尚未使用/.test(await p.$eval('.ai-item', (e) => e.innerText)))
    check('中文 Admin invites (320px): no horizontal overflow', await noOverflow(p))
    await snap(p, 'zh-admin-invites-320')
    await zctx.close()
  }

  // ---- the owner: create (shown once), copy, list, Done hides it, revoke -------------------------------------------------------
  const owner = await newPage(ctx, { tag: TAG })
  const fo = await open(owner, { role: 'super', joined: true, invites })
  await goFriendsTab(owner)
  await openRow(owner, 'super-tools'); await owner.waitForSelector('#lb-super-h', { timeout: 6000 })
  await openRow(owner, 'invites')
  await waitFor(owner, () => document.querySelector('#lb-super-sub-h')?.textContent === 'Admin invites')
  await waitFor(owner, () => /No invites yet\./.test(document.querySelector('.ai-page')?.innerText ?? ''))
  check('Admin invites: its own page (focus on the heading, two history entries) with "Create invite link" and "No invites yet."', (await focusedId(owner)) === 'lb-super-sub-h' && (await histLevel(owner)) === 2 && /Create invite link/.test(await owner.$eval('.ai-page', (e) => e.innerText)))
  await owner.evaluate(() => { window.__copied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.__copied = t } }, configurable: true }) })
  await click(owner, 'Create invite link', '.lb-page button')
  await owner.waitForSelector('.ai-fresh', { timeout: 6000 })
  const link = await owner.$eval('.ai-fresh input', (i) => i.value)
  const token = /#admin-invite=([A-Za-z0-9_-]{43})$/.exec(link)?.[1] ?? ''
  const created = fo.calls.filter((c) => c.path === '/api/super/admin-invites' && c.m === 'POST')
  check('create: one POST with X-TCT; the link is <site>/#admin-invite=<43-character token>', created.length === 1 && created[0].tct === '1' && token.length === 43 && link.startsWith(env.base + '/#admin-invite='), link)
  const fresh = await owner.$eval('.ai-fresh', (e) => e.innerText)
  check('create: the once-only warning "Anyone with this link can become an admin once. It expires in 7 days."', /Anyone with this link can become an admin once\. It expires in 7 days\./.test(fresh) && /you won't be able to see this link again/.test(fresh), fresh)
  check('create: the link field has focus, a real label and is read-only', await owner.$eval('.ai-fresh input', (i) => document.activeElement === i && i.labels?.length === 1 && i.readOnly))
  await click(owner, 'Copy link', '.ai-fresh button')
  await waitFor(owner, () => /Link copied/.test(document.querySelector('.ai-fresh [role=status]')?.textContent ?? ''))
  check('Copy link: the link lands on the clipboard and "Link copied." is announced and shown', (await owner.evaluate(() => window.__copied)) === link && /Link copied/.test(await owner.$eval('.ai-fresh .lb-copied', (e) => e.textContent)))
  await waitFor(owner, () => document.querySelectorAll('.ai-item').length === 1)
  check('list: the new invite shows "Not used yet" with its dates and a Revoke button', await owner.$eval('.ai-item', (e) => /Not used yet/.test(e.innerText) && /Made .+, expires /.test(e.innerText) && !!e.querySelector('button')))
  check('list: never shows the token', !(await owner.$eval('.ai-list', (e) => e.innerText)).includes(token))
  await click(owner, 'Done', '.ai-fresh button')
  await waitFor(owner, () => !document.querySelector('.ai-fresh'))
  check('Done: the link is gone from the page for good (only the list remains)', !(await owner.$eval('.lb-page', (e) => e.innerText + [...e.querySelectorAll('input')].map((i) => i.value).join(' '))).includes(token))
  // a second invite, revoked
  await click(owner, 'Create invite link', '.lb-page button')
  await owner.waitForSelector('.ai-fresh', { timeout: 6000 })
  const link2 = await owner.$eval('.ai-fresh input', (i) => i.value)
  await click(owner, 'Done', '.ai-fresh button')
  await waitFor(owner, () => document.querySelectorAll('.ai-item').length === 2)
  await owner.evaluate(() => document.querySelector('.ai-item button')?.click()) // the newest is first
  await waitFor(owner, () => !!document.querySelector('.ai-item .lb-confirm'))
  check('Revoke asks first: "Revoke this invite? The link will stop working."', /Revoke this invite\? The link will stop working\./.test(await owner.$eval('.ai-item .lb-confirm', (e) => e.innerText)))
  await click(owner, 'Revoke', '.ai-item .lb-confirm button')
  await waitFor(owner, () => document.querySelector('.ai-item')?.dataset.status === 'revoked')
  const del = fo.calls.find((c) => c.m === 'DELETE' && c.path.startsWith('/api/super/admin-invites/'))
  check('revoke: DELETE /api/super/admin-invites/<id> with X-TCT; "Revoked" without a Revoke button; the notice says so', del?.tct === '1' && (await owner.$eval('.ai-item', (e) => /Revoked/.test(e.innerText) && !e.querySelector('button'))) && /Invite revoked/.test(await owner.$eval('.lb-notice', (e) => e.textContent)))
  const hs = await owner.$$eval('.lb-page h2, .lb-page h3', (x) => x.map((h) => h.tagName).join(','))
  check('Admin invites page: an h2 and the list under an h3; fits 390px; buttons at least 44px tall', hs === 'H2,H3' && (await noOverflow(owner)) && (await owner.$$eval('.lb-page button', (bs) => bs.filter((b) => b.offsetParent).every((b) => b.getBoundingClientRect().height >= 43.5))), hs)
  await snap(owner, 'admin-invites-390')

  // ---- a plain learner opens the link: confirm -> admin -> Admin tools appear; the owner sees "Used by" --------------------------
  {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', invites, path: '/#admin-invite=' + token })
    await waitFor(p, () => !!document.querySelector('[data-testid=admin-invite-dialog]'), undefined, 8000)
    check('opening the link: the token leaves the address bar at once and is kept for this tab only (sessionStorage)', (await p.evaluate(() => location.hash)) === '' && (await p.evaluate((t) => !!sessionStorage.getItem('tctrainer.adminInvite')?.includes(t) && !JSON.stringify({ ...localStorage }).includes(t), token)))
    const d = await dialog(p)
    check('a dialog "Become an admin?" (aria-modal) says what admins can do; focus is inside it', d?.phase === 'ask' && d.title === 'Become an admin?' && /Admins can create groups for their class, choose weekly lessons and manage members\./.test(d.text) && d.modal === 'true' && d.focusInside, JSON.stringify(d))
    check('nothing is redeemed before Accept', !f.calls.some((c) => c.path === '/api/admin-invites/redeem'))
    await snap(p, 'admin-invite-ask-390')
    await press(p, 'Accept')
    await phase(p, 'done')
    const r = f.calls.filter((c) => c.path === '/api/admin-invites/redeem')
    check('Accept: one POST /api/admin-invites/redeem with just the token and X-TCT', r.length === 1 && r[0].body.token === token && Object.keys(r[0].body).length === 1 && r[0].tct === '1', JSON.stringify(r))
    const d2 = await dialog(p)
    check('success: "You\'re now an admin" and "Admin tools are on the Friends tab"; the stored token is gone', d2?.title === "You're now an admin" && /Admin tools are on the Friends tab/.test(d2.text) && (await stored(p)) === null, JSON.stringify(d2))
    await press(p, 'Open Friends')
    await p.waitForSelector('.lb-manage [data-admin-row=admin-tools]', { timeout: 8000 })
    check('Open Friends: the Admin tools tile is there (and no Super admin tools)', !(await p.$(DIALOG)) && !(await p.$('[data-admin-row=super-tools]')))
    await p.close()
  }
  await owner.goBack()
  await owner.waitForSelector('#lb-super-h', { timeout: 6000 })
  await openRow(owner, 'invites')
  await waitFor(owner, () => document.querySelectorAll('.ai-item').length === 2 && !!document.querySelector('.ai-item[data-status=used]'))
  const used = await owner.$eval('.ai-item[data-status=used]', (e) => e.innerText)
  check('the owner\'s list: the first invite now says "Used by Brave Otter (teacher@school.example)", with no Revoke button', /Used by Brave Otter \(teacher@school\.example\)/.test(used) && !(await owner.$('.ai-item[data-status=used] button')), used)

  // ---- reusing the link, or the revoked one: the same plain error; nothing is granted --------------------------------------------
  for (const [what, l] of [['the used link again', link], ['the revoked link', link2]]) {
    const p = await newPage(ctx, { tag: TAG })
    const f = await open(p, { role: 'user', invites, path: l.slice(env.base.length) })
    await waitFor(p, () => !!document.querySelector('[data-testid=admin-invite-dialog]'), undefined, 8000)
    await press(p, 'Accept')
    await phase(p, 'error')
    const d = await dialog(p)
    check(`${what}: "This invite link doesn't work" (used, expired or revoked: one message); the role is unchanged`, d?.title === "This invite link doesn't work" && /used already, expired or been revoked/.test(d.text) && f.role === 'user', JSON.stringify(d))
    await press(p, 'Close')
    await waitFor(p, () => !document.querySelector('[data-testid=admin-invite-dialog]'))
    check(`${what}: Close forgets the link`, (await stored(p)) === null)
    await p.close()
  }

  // ---- signed out: sign in first (the token waits), then the dialog; Escape (Not now) forgets it ----------------------------------
  {
    await click(owner, 'Create invite link', '.lb-page button')
    await owner.waitForSelector('.ai-fresh', { timeout: 6000 })
    const l3 = await owner.$eval('.ai-fresh input', (i) => i.value)
    await click(owner, 'Done', '.ai-fresh button')
    const sctx = await env.browser.createBrowserContext() // a browser that was never signed in (no sign-in marker in storage)
    const p = await newPage(sctx, { tag: TAG })
    const f = await open(p, { role: 'user', signedIn: false, invites, path: l3.slice(env.base.length) })
    await p.waitForSelector('.ai-note', { timeout: 8000 })
    const t = await p.$eval('.ai-note', (e) => e.innerText)
    check('signed out: a card "You have an admin invite. Sign in first, then you can accept it." and no dialog yet', /You have an admin invite/.test(t) && /Sign in first, then you can accept it\./.test(t) && !(await p.$(DIALOG)) && !f.calls.some((c) => c.path === '/api/admin-invites/redeem'), t)
    await press(p, 'Sign in')
    await p.waitForSelector('.account input[type=email]', { timeout: 8000 })
    await p.type('.account input[type=email]', 'teacher@school.example')
    await p.click('.account .acct-check input')
    await click(p, 'Send code', '.account button')
    await p.waitForSelector('.account input.acct-code', { timeout: 5000 })
    await p.type('.account input.acct-code', '123456')
    await waitFor(p, () => !!document.querySelector('[data-testid=admin-invite-dialog]'), undefined, 10000)
    check('after signing in: the "Become an admin?" dialog opens with the kept token', (await dialog(p))?.title === 'Become an admin?')
    await p.keyboard.press('Escape')
    await waitFor(p, () => !document.querySelector('[data-testid=admin-invite-dialog]'))
    check('Escape (Not now): the dialog closes, nothing is redeemed and the token is forgotten', !f.calls.some((c) => c.path === '/api/admin-invites/redeem') && (await stored(p)) === null)
    await sctx.close()
  }

  // ---- an admin opening a link: friendly no-op, the invite stays unused; admins and learners never see Admin invites ---------------
  {
    const spare = invites.find((x) => x.status === 'unused')
    const before = invites.filter((x) => x.status === 'unused').length
    const p = await newPage(ctx, { tag: TAG })
    await open(p, { role: 'admin', ownClass: true, joined: true, invites, path: '/#admin-invite=' + spare.token })
    await waitFor(p, () => !!document.querySelector('[data-testid=admin-invite-dialog]'), undefined, 8000)
    await press(p, 'Accept')
    await phase(p, 'already')
    check('already an admin: "You\'re already an admin", and the invite is not used up', (await dialog(p))?.title === "You're already an admin" && invites.filter((x) => x.status === 'unused').length === before)
    await press(p, 'Close')
    await goFriendsTab(p)
    await p.waitForSelector('[data-admin-row=admin-tools]', { timeout: 8000 })
    const st = await p.evaluate(async () => (await fetch('/api/super/admin-invites')).status)
    check('an admin who is not the owner: no Super admin tools tile, no Admin invites row, and the list answers 403', !(await p.$('[data-admin-row=super-tools], [data-admin-row=invites]')) && st === 403)
    await p.close()
  }
  {
    const p = await newPage(ctx, { tag: TAG })
    await open(p, { role: 'user', joined: true, invites })
    await goFriendsTab(p)
    check('a plain learner: no admin tiles and no Admin invites', !(await p.$('.lb-manage, [data-admin-row=invites]')))
    await p.close()
  }
  await owner.close()

  for (let i = errors.length - 1; i >= errors0; i--) {
    if (errors[i].startsWith(TAG) && /Failed to load resource: the server responded with a status of 4(00|01|03|04|29)/.test(errors[i])) errors.splice(i, 1)
  }
  check('admin invites: no page errors', errors.length === errors0, errors.slice(errors0).join(' | '))
  await ctx.close()
}
