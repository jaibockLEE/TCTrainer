import { afterEach, describe, expect, it, vi } from 'vitest'

// The Study and Progress words in a Chinese run (the language is read once at import time, so each test loads fresh modules).
const zhRun = () => {
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ uiLang: 'zh-TW' }), setItem: () => {}, removeItem: () => {} })
  vi.resetModules()
}
/** English words of three or more letters left in a Chinese string (XP stays XP). */
const english = (s: string) => (s.replace(/\bXP\b/g, '').match(/[A-Za-z]{3,}/g) ?? [])

const LV = { level: 14, tier: '', into: 100, span: 396, toNext: 296, atMax: false }
const status = {
  reviews: { ok: false, left: 3, done: 1 }, recall: { ok: false, progress: 0.4, speakWrite: 0.4, lessonRuns: 0, lessonMs: 0 },
  answers: { ok: true, count: 30, goal: 30 }, complete: false,
}

describe('Study and Progress words in Chinese', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

  it('the XP box: level, tier, weekly goal and the no-goal hint', async () => {
    zhRun()
    const { levelFor } = await import('../xp/levels')
    const xp = await import('../../components/xpView')
    const lv = levelFor(4100)
    expect(lv.tier).toBe('新芽')
    const m = xp.xpBarModel(4100, lv)
    expect(m.heading).toBe(`第 ${lv.level} 級 · 新芽`)
    expect(m.detail).toBe(`再 ${lv.toNext} XP 升到第 ${lv.level + 1} 級`)
    expect(xp.ringModel(4100, lv).valueText).toBe(`第 ${lv.level} 級，再 ${lv.toNext} XP 升到第 ${lv.level + 1} 級`)
    expect(xp.weekBoxModel(600, 500, null).label).toBe('本週目標達成')
    expect(xp.weekBoxModel(300, 500, null).label).toBe('本週 300 / 500 XP')
    expect(xp.weekBoxModel(300, null, 900).hint).toBe('還沒設定目標。大約 900 XP 很適合你。')
    expect(xp.levelUpText({ ...LV, tier: '小苗' }, { ...LV, level: 8, tier: '新芽' }).body).toContain('新芽')
    expect(xp.streakLabel(5, false, 1)).toBe('連續 5 天，今天的目標還沒完成，存了 1 個連續保護')
    for (const s of [m.heading, m.detail, m.valueText, xp.xpBarModel(0, levelFor(0)).valueText, xp.weekBoxModel(10, null, null).valueText]) expect(english(s)).toEqual([])
  })

  it('Progress: dates, chart and table text, recap and pace', async () => {
    zhRun()
    const p = await import('../../components/progressModel')
    expect(p.weekLabel('2026-11-07')).toBe('11月7日')
    expect(p.weekName('2026-11-02')).toBe('11月2日那週')
    expect(p.WEEKDAYS[0]).toBe('週一')
    const weeks = [{ start: '2026-11-02', xp: 400, activeDays: 0, daily: [100, 0, 0, 0, 0, 0, 0], isCurrent: true }]
    expect(p.tableRows(weeks, 300)[0]).toEqual({ week: '11月2日那週', xp: '400 XP', activeDays: '7 天中 0 天', note: '本週，還在進行，達到目標' })
    expect(p.barChartModel(weeks, null).bars[0].label).toBe('11/2')
    const texts = [
      p.chartSummary(weeks, 300), p.compareLine(410, 380), p.paceLabel('beating'), p.paceLabel('on-pace'), p.paceLabel('warming-up'),
      p.recapText({ xp: 1020, rankAmongWeeks: 3, ofWeeks: 9, vsAverage: 'above' }), p.recapText({ xp: 10, rankAmongWeeks: 1, ofWeeks: 4, vsAverage: null }),
      p.goalLine(420, 900), p.lineChartModel(weeks[0], weeks, 0).mineLabel,
    ]
    for (const s of texts) expect(english(s), s).toEqual([])
    expect(p.recapText({ xp: 1020, rankAmongWeeks: 3, ofWeeks: 9, vsAverage: null })).toBe('上週：1,020 XP，在 9 週裡排第 3')
  })

  it('mastery: level names, book rows, the histogram and words that moved up', async () => {
    zhRun()
    const m = await import('../../components/masteryView')
    expect(m.LEVEL_NAMES).toEqual(['新字', '看過', '認得', '記得', '會寫', '熟練'])
    expect(m.levelLabel(3)).toBe('第 3 級（共 5 級）：記得')
    expect(m.masteryText(62)).toBe('熟練度 62%')
    const texts = [
      m.masterySpoken(62, 'mastered'), m.suggestionText(4, 3, 40), m.bookRowSummary({ book: 2, pct: 40, counts: [1, 2, 3, 4, 5, 6], total: 21 }),
      m.histogramModel([1, 2, 3, 4, 5, 6]).summary,
    ]
    for (const s of texts) expect(english(s), s).toEqual([])
  })

  it('practice: when a word comes back, the goal parts, writing and speaking words', async () => {
    zhRun()
    const { describeInterval } = await import('../grading')
    expect(describeInterval(10 * 60_000)).toBe('10 分鐘')
    expect(describeInterval(3 * 86_400_000)).toBe('3 天')
    const g = await import('../../components/goalModel')
    for (const r of g.goalStepRows(status, 10)) for (const s of [r.label, r.detail]) expect(english(s), s).toEqual([])
    expect(g.goalSummary(status).title).toBe('完成 1 / 3 部分')
    const w = await import('../../components/exercises/writeReveal')
    expect(w.mistakesText(2)).toBe('錯 2 筆')
    expect(w.hiddenCharLabel(0)).toBe('第 1 個字')
    const { writingStatus } = await import('../writing')
    expect(english(writingStatus(undefined, 8).label)).toEqual([])
    const { speechVerdict } = await import('../speechMatch')
    expect(english(speechVerdict(true, 0.2, 0.5).message)).toEqual([])
    const { SCORE_TEXT } = await import('./study')
    const score = { score: 62, passed: false, wordScore: 80, toneScore: 40, used: 'both' as const }
    for (const s of [SCORE_TEXT.headline(score), SCORE_TEXT.parts(score), SCORE_TEXT.announcement(score), SCORE_TEXT.coach(score)]) expect(english(s), s).toEqual([])
    const { EXERCISES, SENTENCE_DRILL } = await import('../exercises')
    for (const e of [...EXERCISES, SENTENCE_DRILL]) expect(english(e.name + e.description), e.description).toEqual([])
    const { lessonLabel } = await import('../../components/focusModel')
    expect(lessonLabel('2-5')).toBe('第 2 冊 · 第 5 課')
  })

  it('an English run keeps the English words', async () => {
    const { STUDY, SCORE_TEXT, monthDay } = await import('./study')
    expect(STUDY.bookLesson(2, 5)).toBe('Book 2 · Lesson 5')
    expect(monthDay(10, 7)).toBe('Nov 7')
    expect(SCORE_TEXT.headline({ score: 78, passed: true })).toBe('Score 78 · Pass')
  })
})
