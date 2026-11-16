import { afterEach, describe, expect, it, vi } from 'vitest'

// The Friends, groups, teacher and admin texts in a Chinese run (the language is read once at start-up, so each test
// loads the modules again with the Chinese setting saved). The English run is covered by the models' own tests.
describe('Friends texts in Chinese', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })
  const zh = () => { vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ uiLang: 'zh-TW' }) }); vi.resetModules() }

  it('the board model: failures, names, dates, times, counts and roles', async () => {
    zh()
    const m = await import('../../components/leaderboardModel')
    expect(m.failureCopy('bad_code')).toBe('這個代碼無法使用，請檢查後再試一次。')
    expect(m.failureCopy('other')).toBe('發生錯誤，請再試一次。')
    expect(m.nameProblem('a', 20)).toBe('至少要 2 個字。')
    expect(m.nameProblem('a'.repeat(25), 20)).toBe('最多 20 個字。')
    expect(m.shortDate('2026-11-02')).toBe('11月2日')
    const now = Date.parse('2026-11-12T12:00:00Z')
    expect(m.weekChoices(now).map((w) => w.label).slice(0, 3)).toEqual(['本週', '上週', '10月26日那週'])
    expect(m.weekHeadline('2026-10-26', now)).toBe('10月26日那週')
    expect(m.agoText(now, now)).toBe('剛剛')
    expect(m.agoText(now - 5 * 60_000, now)).toBe('5 分鐘前')
    expect(m.agoText(now - 3 * 3_600_000, now)).toBe('3 小時前')
    expect(m.agoText(now - 86_400_000, now)).toBe('昨天')
    expect(m.asOfText(now, now, false)).toBe('更新時間：剛剛')
    expect(m.asOfText(now, now, true)).toBe('最後更新：剛剛')
    expect(m.daysText(0)).toBe('7 天中 0 天')
    expect(m.membersLine(6)).toBe('6 位成員')
    expect(m.membersLine(1)).toBe('1 位成員')
    expect(m.placesLine(7, 60)).toBe('已使用 7 / 60 個名額')
    expect([m.roleLabel('owner'), m.roleLabel('admin'), m.roleLabel('member')]).toEqual(['擁有者', '管理員', '成員'])
    // Nicknames are never translated.
    expect(m.joinNotice('Brave Otter', '🦦')).toBe('群組成員會看到你的暱稱（Brave Otter 🦦）、表情符號，以及每週 XP 和排名。你的電子郵件絕不會顯示。')
  })

  it('the weekly lessons model: lesson labels, saved and upcoming notes, the explainer', async () => {
    zh()
    const f = await import('../../components/focusModel')
    expect(f.lessonLabel('2-5')).toBe('第 2 冊 · 第 5 課')
    expect(f.lessonLabelPlain('2-5')).toBe('第 2 冊第 5 課')
    expect(f.lessonLabel('odd')).toBe('odd')
    const now = Date.parse('2026-11-12T12:00:00Z')
    expect(f.savedMessage('Class 3B', { enabled: true, lessons: ['1-1'], from: 'now' }, now)).toBe('課程已儲存。「Class 3B」本週會看到這一課。')
    expect(f.savedMessage('Class 3B', { enabled: true, lessons: ['1-1', '1-2'], from: 'next' }, now)).toBe('課程已儲存。「Class 3B」從下週（11月16日）起會看到這 2 課。')
    expect(f.savedMessage('Class 3B', { enabled: false, lessons: [], from: 'now' }, now)).toBe('「Class 3B」的每週課程已關閉。過去幾週的課程會保留。')
    expect(f.upcomingNote({ week: '2026-11-09', canManage: true, focus: { enabled: true, lessons: [] }, upcoming: { from: '2026-11-16', enabled: true, lessons: ['1-1', '2-3'] } } as never))
      .toBe('已儲存：從11月16日起，每週課程是第 1 冊 · 第 1 課、第 2 冊 · 第 3 課。')
    expect(f.FOCUS_EXPLAINER).toMatch(/^「本週課程」/)
  })

  it('the Getting started checklist, the people list and the label objects', async () => {
    zh()
    const t = await import('../../components/teacherModel')
    const s = t.checklistState({ groupName: 'Class 3B', shared: false, lessonsSet: false })
    expect(s.progress).toBe('已完成 1 / 3 步')
    expect(s.steps[0]!.status).toBe('完成：Class 3B')
    const u = await import('../adminUsers')
    expect(u.sinceText(0, 1)).toBe('從未')
    expect(u.sinceText(Date.now() - 3 * 86_400_000, Date.now())).toBe('3 天前')
    expect(u.ageText(0)).toBe('不到一天')
    expect(u.ageText(90)).toBe('3 個月')
    const a = await import('../admins')
    expect(a.adminFailureCopy('bad_request')).toBe('這個電子郵件地址看起來不太對。')
    const fb = await import('../feedback')
    expect(fb.inboxFailureCopy('forbidden')).toBe('只有擁有者可以讀取意見回饋。')
    const l = await import('../labels')
    expect(l.ADMIN.tools).toBe('管理工具')
    expect(l.ADMIN.membersLoaded(15)).toBe('15 位成員。')
    expect(l.SUPER.tools).toBe('超級管理工具')
    expect(l.SUPER.feedbackUnread(0)).toBe('沒有未讀的訊息')
    expect(l.SUPER.feedbackUnread(3)).toBe('3 則未讀')
    expect(l.TEACHER_ACCESS.listCount(0)).toBe('沒有待處理的申請')
    expect(l.TEACHER_ACCESS.listCount(2)).toBe('2 個申請待處理')
    const walk = (v: unknown): string[] => typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(walk) : []
    const x = await import('./friends')
    for (const o of [l.ADMIN, l.SUPER, l.TEACHER_ACCESS, x.LB_FAIL, x.LB_MODEL, x.BOARD, x.CODE, x.ADMIN_PAGES, x.ADMINS, x.PEOPLE, x.INBOX, x.INVITE, x.FOCUS, x.TEACHERS]) {
      // Nothing left blank, and every plain string is Chinese (has at least one CJK character) except the few that are just punctuation or XP.
      for (const v of walk(o)) {
        expect(v.trim().length).toBeGreaterThan(0)
        if (v !== 'XP' && v !== x.FOCUS.listSep) expect(v, v).toMatch(/[㐀-鿿]/)
      }
    }
    expect(x.AVATAR_NAMES_ZH).toHaveLength(24)
    expect(x.dateLocale).toBe('zh-TW')
  })
})
