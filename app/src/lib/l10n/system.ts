// Chinese (Taiwan) words for the "system" screens: account and sync, backup and restore, the update dialog, the move notice,
// the intro, About / What's new / Credits and the tools' leftovers. One-off sentences sit next to their English in the
// components as tr(en, zh); what more than one screen shares, and the date/number formats, live here. AI-written, not
// proofread by the owner (see lib/i18n.ts).
import { isZh, L } from '../i18n'

/** The locale used for dates and numbers: Taiwan in the Chinese interface, the device's own otherwise (as before). */
const LOCALE: string | undefined = isZh ? 'zh-TW' : undefined

/** A date like "2026/11/15" (Chinese) or the device's own short date (English, unchanged). */
export const fmtDate = (d: Date): string => d.toLocaleDateString(LOCALE)
/** A date and time (Chinese: Taiwan format; English: the device's own, unchanged). */
export const fmtDateTime = (d: Date): string => d.toLocaleString(LOCALE)
/** A whole number with separators (Chinese: Taiwan format; English: the device's own, unchanged). */
export const fmtNum = (n: number): string => n.toLocaleString(LOCALE)

/** "2026-11-05" written in Chinese: "2026年11月5日" (no names to translate, so the same on every device). */
export function zhIsoDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) return iso
  return `${m[1]}年${Number(m[2])}月${Number(m[3])}日`
}

/** What a backup file holds, in Chinese (the English is written out in the components, unchanged). */
export function backupSummaryZh(s: { exportedAt: Date | null; cards: number; answers: number; days: number; lessons: number }, { days, dateOnly }: { days: boolean; dateOnly: boolean }): string {
  const saved = s.exportedAt ? `儲存於 ${dateOnly ? fmtDate(s.exportedAt) : fmtDateTime(s.exportedAt)}。` : ''
  const parts = [`${fmtNum(s.cards)} 張卡片`, `${fmtNum(s.answers)} 次作答`]
  if (days) parts.push(`${fmtNum(s.days)} 天練習`)
  if (s.lessons > 0) parts.push(`完成 ${fmtNum(s.lessons)} 課`)
  return `${saved}${parts.join('、')}。`
}

/** Words several system screens share. */
export const SYSTEM = L({
  readFileFailed: "Couldn't read that file.",
  restoreThis: 'Restore this backup?',
  back: 'Back',
  cancel: 'Cancel',
  notNow: 'Not now',
  dismiss: 'Dismiss',
  close: 'Close',
  ok: 'OK',
  tryAgain: 'Try again',
  signInWithEmail: 'Sign in with email',
  exportMyData: 'Export my data',
  checkForUpdates: 'Check for updates',
  codeFromEmail: 'Code from your email',
  thirteen: 'I am 13 or older',
  sending: 'Sending...',
  keepAccount: 'Keep my account',
  deleteAccount: 'Delete my account',
  book: (n: number) => `Book ${n}`,
  lesson: (n: number) => `Lesson ${n}`,
  play: (hanzi: string) => `Play ${hanzi}`,
} as const, {
  readFileFailed: '無法讀取這個檔案。',
  restoreThis: '要還原這個備份嗎？',
  back: '返回',
  cancel: '取消',
  notNow: '以後再說',
  dismiss: '關閉',
  close: '關閉',
  ok: '好',
  tryAgain: '再試一次',
  signInWithEmail: '用電子郵件登入',
  exportMyData: '匯出我的資料',
  checkForUpdates: '檢查更新',
  codeFromEmail: '電子郵件裡的驗證碼',
  thirteen: '我已滿 13 歲',
  sending: '傳送中…',
  keepAccount: '保留我的帳號',
  deleteAccount: '刪除我的帳號',
  book: (n: number) => `第 ${n} 冊`,
  lesson: (n: number) => `第 ${n} 課`,
  play: (hanzi: string) => `播放 ${hanzi}`,
})
