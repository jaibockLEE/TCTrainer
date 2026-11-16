// Interface words of the Study tab (home, lesson word list, practice sessions and exercises) and the Progress tab, in
// English and Traditional Chinese (Taiwan). See lib/i18n.ts. The Chinese is AI-written and has not been proofread.
// Lesson content (words, meanings, dialogue lines, lesson titles) is never translated here.
import { L, isZh } from '../i18n'
import { PARTIAL_MIN, PASS_SCORE, scoreAnnouncement, scoreCoach, scoreHeadline, scoreParts, type SpeechScore } from '../speech/score'

/** Words used on several Study and practice screens. */
export const STUDY = L({
  bookLesson: (book: number, lesson: number) => `Book ${book} · Lesson ${lesson}`,
  bookLessonPlain: (book: number, lesson: number) => `Book ${book} lesson ${lesson}`,
  book: (book: number) => `Book ${book}`,
  lesson: (lesson: number) => `Lesson ${lesson}`,
  left: (n: number) => `${n} left`,
  endSession: 'End session',
  allDone: 'All done',
  keepPracticing: 'Keep practicing',
  loading: 'Loading…',
  backHome: 'Back to home',
  sentencesReady: 'Getting your sentences ready…',
  sentenceTag: 'sentence',
  next: 'Next →',
  showAnswer: 'Show answer',
  answer: 'Answer',
  listen: '▶ Listen',
  playAudio: 'Play audio',
  play: (hanzi: string) => `Play ${hanzi}`,
  notQuite: 'Not quite',
  yes: 'Yes',
  dueWords: 'Due words',
} as const, {
  bookLesson: (book: number, lesson: number) => `第 ${book} 冊 · 第 ${lesson} 課`,
  bookLessonPlain: (book: number, lesson: number) => `第 ${book} 冊第 ${lesson} 課`,
  book: (book: number) => `第 ${book} 冊`,
  lesson: (lesson: number) => `第 ${lesson} 課`,
  left: (n: number) => `還有 ${n} 個`,
  endSession: '結束練習',
  allDone: '全部完成',
  keepPracticing: '繼續練習',
  loading: '載入中…',
  backHome: '回到首頁',
  sentencesReady: '正在準備句子…',
  sentenceTag: '句子',
  next: '下一個 →',
  showAnswer: '顯示答案',
  answer: '答案',
  listen: '▶ 聽',
  playAudio: '播放聲音',
  play: (hanzi: string) => `播放 ${hanzi}`,
  notQuite: '不太對',
  yes: '對',
  dueWords: '到期單字',
})

/** The pinyin builder's hints and wrong-answer notes (English is lib/pinyinPick.ts, which must stay free of the DOM for Node). */
export const PINYIN_PICK_ZH = {
  hint: { 'pick-first': '先選音，再選它的聲調', full: '已經填滿了。請點「檢查答案」或「復原」' },
  fault: { tone: '音對了，聲調不對。', sound: '音不一樣。' },
} as const

/**
 * The speaking score's words (lib/speech/score.ts) in the interface language. score.ts itself stays free of i18n because
 * the service worker build imports it (through lib/lesson/xp.ts) and has no localStorage.
 */
type ScoreView = Pick<SpeechScore, 'score' | 'passed' | 'wordScore' | 'toneScore' | 'used'>
const zhLabel = (r: Pick<SpeechScore, 'score' | 'passed'>) => (r.passed ? '通過' : r.score >= PARTIAL_MIN ? '差一點' : '繼續練習')
export const SCORE_TEXT = {
  headline: (r: Pick<SpeechScore, 'score' | 'passed'>): string => (isZh ? `分數 ${r.score} · ${zhLabel(r)}` : scoreHeadline(r)),
  parts: (r: Pick<SpeechScore, 'wordScore' | 'toneScore'>): string => (isZh
    ? [r.wordScore === null ? '' : `字 ${r.wordScore}`, r.toneScore === null ? '' : `聲調 ${r.toneScore}`].filter(Boolean).join(' · ')
    : scoreParts(r)),
  announcement: (r: ScoreView): string => {
    if (!isZh) return scoreAnnouncement(r)
    if (r.used === 'none') return ''
    const parts = [r.wordScore === null ? '' : `字 ${r.wordScore} 分。`, r.toneScore === null ? '' : `聲調 ${r.toneScore} 分。`].join('')
    return `分數 ${r.score} 分（滿分 100）。${zhLabel(r)}。${parts}`
  },
  coach: (r: Pick<SpeechScore, 'passed' | 'wordScore' | 'toneScore' | 'used'>): string => {
    if (!isZh) return scoreCoach(r)
    if (r.used === 'none') return ''
    if (r.passed) return (r.toneScore ?? 100) < 100 || (r.wordScore ?? 100) < 100 ? '說得很好，有幾個音還可以更清楚。' : '說得很好。'
    const wordsOk = r.wordScore !== null && r.wordScore >= PASS_SCORE
    const tonesOk = r.toneScore !== null && r.toneScore >= PASS_SCORE
    if (wordsOk && r.toneScore !== null) return '字都聽得出來。再練習聲調：再聽一次，然後再試一次。'
    if (tonesOk && r.wordScore !== null) return '你的聲調不錯。有些字沒有認出來：請再試一次，說慢一點。'
    if (r.used === 'tones') return '再練習聲調：再聽一次，然後再試一次。'
    if (r.used === 'words') return '有些字沒有認出來：請再試一次，說慢一點。'
    return '再聽一次這句，然後再試一次，說慢一點。'
  },
}

/** The six mastery levels of a word (0-5). */
export const LEVEL_NAMES_ZH = ['新字', '看過', '認得', '記得', '會寫', '熟練'] as const

/** XP rank names (lib/xp/levels.ts TIERS, in the same order). */
export const TIER_NAMES_ZH = ['小苗', '新芽', '竹子', '松樹', '梅花'] as const

/** "Oct 26" / "10月26日" from a month index (0-11) and day. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthDay = (month: number, day: number): string => (isZh ? `${month + 1}月${day}日` : `${MONTHS[month]} ${day}`)

/** Weekday labels Monday first, for the Progress chart. */
export const WEEKDAY_LABELS = isZh ? ['週一', '週二', '週三', '週四', '週五', '週六', '週日'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
