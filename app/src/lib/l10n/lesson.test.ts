import { afterEach, describe, expect, it, vi } from 'vitest'

// The guided-lesson words in a Chinese run (the app's language is read once at start-up, so the modules are re-imported
// with the setting stubbed). The English run is covered by the helpers' own tests, which still expect the old wording.
describe('guided-lesson words in 繁體中文', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })
  const zh = async () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ uiLang: 'zh-TW' }) })
    vi.resetModules()
  }

  it('every Chinese string is filled in and has no English words left (XP and JSON may stay)', async () => {
    await zh()
    const l10n = await import('./lesson')
    // Call every function with sample arguments, and walk every object.
    const sample = (f: (...a: never[]) => string) => (f as (...a: unknown[]) => string)(2, 3, 1, 4)
    const walk = (v: unknown): string[] => typeof v === 'string' ? [v]
      : typeof v === 'function' ? [sample(v as (...a: never[]) => string)]
        : v && typeof v === 'object' ? Object.entries(v).filter(([k]) => k !== 'join').flatMap(([, x]) => walk(x)) : []
    const all = Object.values(l10n).flatMap(walk)
    expect(all.length).toBeGreaterThan(150)
    for (const s of all) {
      expect(s.trim().length, JSON.stringify(s)).toBeGreaterThan(0)
      expect(s.replace(/\b(XP|JSON)\b/g, ''), s).not.toMatch(/[A-Za-z]{3,}/)
    }
  })

  it('the screen-reader announcements and hearts', async () => {
    await zh()
    const { verdictAnnouncement, almostAnnouncement } = await import('../lesson/announce')
    const { heartAnnouncement } = await import('../lesson/hearts')
    const vocab = { type: 'vocab-choice' } as Parameters<typeof verdictAnnouncement>[0]
    const pairs = { type: 'match-pairs' } as Parameters<typeof verdictAnnouncement>[0]
    expect(verdictAnnouncement(vocab, { correct: true, expected: 'x' })).toBe('答對了。')
    expect(verdictAnnouncement(vocab, { correct: false, expected: '你好', nearMiss: true }, heartAnnouncement(1, 5)))
      .toBe('不太對。答案是 你好。詞都對了，順序不對。愛心裂開了。還剩 9 次機會。')
    expect(verdictAnnouncement(pairs, { correct: false, expected: 'a', mistakes: 3 })).toBe('不太對。配錯 3 次。')
    expect(verdictAnnouncement(vocab, { correct: false, expected: 'x', score: 62, partial: true })).toBe('快到了。62 分。拿到部分分數，沒有失去愛心。')
    expect(verdictAnnouncement(vocab, { correct: false, expected: 'mā', pinyinFault: 'tone' })).toBe('不太對。音對了，聲調不對。答案是 mā。')
    expect(heartAnnouncement(2, 5)).toBe('愛心碎了。還剩 8 次機會。')
    expect(almostAnnouncement('tones')).toMatch(/^好接近了！/)
  })

  it('labels built by the lesson helpers', async () => {
    await zh()
    const { toneNote } = await import('../lesson/intro')
    const { tickedLabel } = await import('../lesson/autoTick')
    const { resumeLabel } = await import('../lesson/resume')
    const { TILE_LABEL, PUNCT_TILE_LABEL, MISSING_LABEL } = await import('../lesson/tiles')
    expect(toneNote('nǐ')).toBe('聲調：低降（第三聲）')
    expect(toneNote('péngyou')).toBe('聲調：上揚 + 輕而短（第二聲 + 輕聲）')
    expect(toneNote('')).toBe('')
    expect(tickedLabel({ book: 2, lesson: 3 }, 2)).toBe('第 3 課')
    expect(tickedLabel({ book: 3, lesson: 1 }, 2)).toBe('第 3 冊第 1 課')
    expect(resumeLabel({ at: 12, of: 36 })).toBe('繼續 · 第 12 步，共 36 步')
    expect(resumeLabel({ at: 0, of: 0 })).toBe('繼續')
    expect(TILE_LABEL.misplaced).toBe('詞對了，位置不對')
    expect(PUNCT_TILE_LABEL.absent).toBe('標點符號，這句話裡沒有')
    expect(MISSING_LABEL).toBe('你的答案少了這個')
  })

  it('the Fix your mistakes section', async () => {
    await zh()
    const { LESSON_FIX } = await import('./lesson')
    expect(LESSON_FIX.title).toBe('來訂正錯題吧')
    expect(LESSON_FIX.lead(3)).toBe('你有 3 題答錯了。慢慢來，每一題都好好想一想。')
    expect(LESSON_FIX.chip(2, 4)).toBe('錯題 2/4')
    expect(LESSON_FIX.fixed(2, 3)).toBe('3 題錯題訂正了 2 題。')
  })

  it('English stays exactly as before', async () => {
    const { LESSON_SUMMARY, LESSON_TEACH, LESSON_FRAME, LESSON_WRITE } = await import('./lesson')
    expect(LESSON_SUMMARY.heartsLeft(1, true, 1)).toBe('1 heart left (one cracked), 1 try to spare.')
    expect(LESSON_SUMMARY.writingLine(2, 3, 1)).toBe('Writing: 2 of 3 characters practiced (1 qualified)')
    expect(LESSON_TEACH.lead(1, true)).toBe('Here is 1 new word from the conversation you just heard. Tap it to hear it, then try saying it aloud.')
    expect(LESSON_TEACH.lead(3, false)).toBe('Here are 3 new words for this lesson. Tap each one to hear it, then try saying it aloud.')
    expect(LESSON_FRAME.wrongPairings(1)).toBe('1 wrong pairing.')
    const { LESSON_FIX } = await import('./lesson')
    expect(LESSON_FIX.lead(1)).toBe('You missed 1 question. Take your time and think each one through.')
    expect(LESSON_FIX.lead(2)).toBe('You missed 2 questions. Take your time and think each one through.')
    expect(LESSON_FIX.chip(2, 4)).toBe('Mistake 2 of 4')
    expect(LESSON_FIX.fixed(1, 1)).toBe('Fixed 1 of 1 mistake.')
    expect(LESSON_FIX.fixed(2, 3)).toBe('Fixed 2 of 3 mistakes.')
    expect(LESSON_WRITE.oneDone(LESSON_WRITE.reps(4, 5, LESSON_WRITE.mistakes(1)))).toBe('Character done: 4 of 5 reps unassisted, 1 stroke mistake')
  })
})
