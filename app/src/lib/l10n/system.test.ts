import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupSummaryZh, fmtNum, SYSTEM, zhIsoDate } from './system'

const DAY = 86_400_000
const hasHan = (s: string) => /[一-鿿]/.test(s)
/** Latin words of three letters or more, apart from the brand and host names that stay as they are. */
const english = (s: string) => s.replace(/TC Trainer|tctrainer\.app|App/g, '').match(/[A-Za-z]{3,}/g) ?? []

describe('system words in an English run (the test default)', () => {
  it('are the English ones', () => {
    expect(SYSTEM.book(2)).toBe('Book 2')
    expect(SYSTEM.lesson(5)).toBe('Lesson 5')
    expect(SYSTEM.play('你好')).toBe('Play 你好')
    expect(fmtNum(1234)).toBe((1234).toLocaleString())
  })
  it('zhIsoDate writes a date the Chinese way, and leaves anything else alone', () => {
    expect(zhIsoDate('2027-01-04')).toBe('2027年1月4日')
    expect(zhIsoDate('2027-13-04')).toBe('2027-13-04')
    expect(zhIsoDate('soon')).toBe('soon')
  })
  it('backupSummaryZh lists what a backup holds', () => {
    const s = { exportedAt: null, cards: 1200, answers: 30, days: 4, lessons: 0 }
    expect(backupSummaryZh(s, { days: true, dateOnly: false })).toBe(`${fmtNum(1200)} 張卡片、30 次作答、4 天練習。`)
    expect(backupSummaryZh({ ...s, lessons: 2 }, { days: false, dateOnly: true })).toBe(`${fmtNum(1200)} 張卡片、30 次作答、完成 2 課。`)
  })
})

describe('a Chinese run', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })
  const chinese = async () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ uiLang: 'zh-TW' }), setItem: () => {}, removeItem: () => {} })
    vi.resetModules()
  }

  it('the shared words, numbers and the backup summary are Chinese', async () => {
    await chinese()
    const m = await import('./system')
    expect(m.SYSTEM.book(2)).toBe('第 2 冊')
    expect(m.SYSTEM.lesson(5)).toBe('第 5 課')
    expect(m.SYSTEM.play('你好')).toBe('播放 你好')
    expect(m.fmtNum(1234567)).toBe('1,234,567')
    for (const v of Object.values(m.SYSTEM)) if (typeof v === 'string') expect(english(v), v).toEqual([])
    const saved = m.backupSummaryZh({ exportedAt: new Date(2026, 10, 5, 9, 30), cards: 3, answers: 4, days: 1, lessons: 1 }, { days: true, dateOnly: true })
    expect(saved).toBe('儲存於 2026/11/5。3 張卡片、4 次作答、1 天練習、完成 1 課。')
  })

  it('sign-in copy, device dates and the sync chip are Chinese', async () => {
    await chinese()
    const acct = await import('../../components/accountModel')
    for (const v of Object.values(acct.COPY)) { expect(hasHan(v), v).toBe(true); expect(english(v), v).toEqual([]) }
    expect(acct.errorCopy('unauthorised')).toBe('登入已經結束。請重新登入以繼續同步。')
    const now = Date.UTC(2026, 10, 15, 12)
    expect(acct.lastUsedText(now, now)).toBe('今天')
    expect(acct.lastUsedText(now - DAY, now)).toBe('昨天')
    expect(acct.lastUsedText(now - 3 * DAY, now)).toBe('3 天前')
    expect(acct.lastUsedText(Date.UTC(2026, 0, 2, 12), now)).toBe('2026/1/2')
    const { describeStatus } = await import('../sync/status')
    expect(describeStatus({ state: 'idle', pending: 0, lastSyncedAt: now - 120_000 }, now)).toBe('2 分鐘前已同步')
    expect(describeStatus({ state: 'idle', pending: 0, lastSyncedAt: now - 5_000 }, now)).toBe('剛剛已同步')
    for (const state of ['syncing', 'offline', 'paused', 'signed-out-needed', 'update-needed', 'error'] as const) {
      const t = describeStatus({ state, pending: 0 }, now)
      expect(hasHan(t) && english(t).length === 0, `${state}: ${t}`).toBe(true)
    }
  })

  it('the update dialog, the move notice and the backup errors are Chinese', async () => {
    await chinese()
    const { updateProgress } = await import('../autoUpdate')
    expect(updateProgress({ phase: 'downloading', done: 2, total: 4 }).label).toBe('正在下載新版本… 50%')
    expect(updateProgress({ phase: 'installing' }).label).toBe('正在安裝…')
    expect(updateProgress({ phase: 'restarting' }).label).toBe('正在重新啟動 TC Trainer…')
    const move = await import('../moveNotice')
    expect(move.moveHeadline(Date.UTC(2026, 10, 5)).when).toBe('這個網址將在 2027年1月4日停止使用。')
    expect(move.compactText(Date.UTC(2027, 0, 5))).toBe('TC Trainer 已經搬到 tctrainer.app。在那裡用同一個電子郵件登入，你的進度就會跟著過去。')
    const { parseBackup } = await import('../backup')
    expect(() => parseBackup({})).toThrow('這個檔案不是 TC Trainer 的備份。')
    expect(() => parseBackup({ cards: [null], reviews: [] })).toThrow('備份裡的第 1 張卡片已損壞。')
  })

  it('dictionary places, filters and sorts, credits and microphone notes are Chinese', async () => {
    await chinese()
    const dict = await import('../dictionary')
    expect(dict.placeLabel({ book: 2, lesson: 5 })).toBe('第 2 冊第 5 課')
    for (const o of [...dict.FIELDS, ...dict.SORTS]) expect(hasHan(o.label), o.label).toBe(true)
    const { CREDITS } = await import('../credits')
    for (const c of CREDITS) {
      expect(hasHan(c.use), c.use).toBe(true)
      if (c.note) expect(hasHan(c.note), c.note).toBe(true)
    }
    const mic = await import('../mic')
    expect(hasHan(mic.FIRST_NOTICE) && hasHan(mic.DENIED_NOTICE)).toBe(true)
  })
})
