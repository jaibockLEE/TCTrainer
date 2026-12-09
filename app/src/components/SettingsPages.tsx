import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isZh, LANG, tr, UI_LANGS, type UiLang } from '../lib/i18n'
import { backupSummaryZh, SYSTEM } from '../lib/l10n/system'
import { chineseVoices, speakText } from '../lib/audio'
import { BackupError, downloadBackup, readBackupFile, restoreBackup, type Backup, type BackupSummary } from '../lib/backup'
import { useAuth } from '../lib/auth'
import { clearProgress, resetCloud, resetPlan, type ResetChoice } from '../lib/sync'
import { DAILY_GOALS, DEFAULT_GOAL, REVIEW_CAP } from '../lib/goal'
import { settingsTitle, type SettingsPage } from '../lib/labels'
import { LESSON_SPEAK } from '../lib/l10n/lesson'
import { DEFAULT_SESSION_SIZE, SESSION_SIZE_ALL, SESSION_SIZE_CHOICES } from '../lib/sessionSize'
import { CALIBRATION_RECORDINGS, loadVoiceProfile, resetVoiceProfile } from '../lib/tones/analyze'
import type { Strictness } from '../lib/tones/classify'
import { updateSettings, useSettings, type Reading as ReadingMode } from '../lib/settings'
import { AboutSection } from './AboutSection'
import { Credits } from './Credits'
import { AccountPanel } from './AccountPanel'
import { NotificationSettings } from './NotificationSettings'
import { OfflineBooksSettings } from './OfflineBooks'
import { Reading } from './Reading'
import { ReplayIntro } from './ReplayIntro'
import { WeeklyGoalSettings } from './WeeklyGoalPicker'
import { prefersReducedMotion } from './xpView'

/** One Settings page: a back button to the list, its own heading (focus lands on it), then the page's controls. */
export function SettingsPageShell({ page, onBack, children }: { page: SettingsPage; onBack: () => void; children: ReactNode }) {
  const head = useRef<HTMLHeadingElement>(null)
  useEffect(() => { head.current?.focus({ preventScroll: true }) }, [])
  return (
    <section className={`settings settings-page panel settings-page-${page}`} aria-labelledby="settings-page-h" data-page={page}>
      <div className="page-head">
        <button type="button" className="secondary settings-back" onClick={onBack}><span aria-hidden="true">‹ </span>{tr("Back to Settings", "返回設定")}</button>
        <h2 id="settings-page-h" tabIndex={-1} ref={head}>{settingsTitle(page)}</h2>
      </div>
      {children}
    </section>
  )
}

const Check = ({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }) => (
  <label className="radio">
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {children}
  </label>
)

export function AccountPage() {
  return <AccountPanel />
}

/** Daily goal, the weekly XP goal (moved here from the Progress screen) and reminders. */
export function GoalsPage() {
  const s = useSettings()
  return (
    <>
      <fieldset>
        <legend><h3 className="legend-h">{tr("Daily goal", "每日目標")}</h3></legend>
        <label className="row">
          {tr("Daily goal", "每日目標")}
          <select id="settings-daily-goal" value={s.dailyGoal ?? DEFAULT_GOAL} onChange={(e) => updateSettings({ dailyGoal: Number(e.target.value) })}>
            {DAILY_GOALS.map((g) => <option key={g} value={g}>{tr(`${g} answers a day`, `每天 ${g} 題`)}</option>)}
          </select>
        </label>
        <p className="note small">
          {tr(`A day is complete, and counts toward your streak, when you've done the reviews that are due (or ${REVIEW_CAP} of them), Speaking or Writing practice, and your daily number of answers.`,
            `做完今天到期的複習（或 ${REVIEW_CAP} 個）、口說或書寫練習，以及每天的題數，這一天就完成了，也會算進你的連續天數。`)}
        </p>
      </fieldset>
      <fieldset>
        <legend><h3 className="legend-h">{tr("Weekly goal", "每週目標")}</h3></legend>
        <WeeklyGoalSettings />
      </fieldset>
      <NotificationSettings />
    </>
  )
}

export function LessonsPage() {
  const s = useSettings()
  return (
    <>
      <fieldset>
        <legend><h3 className="legend-h">{tr("Lessons", "課程")}</h3></legend>
        <label className="row">
          {tr("New words per day", "每天的新單字")}
          <input
            type="number" min={0} max={100} value={s.newPerDay}
            onChange={(e) => updateSettings({ newPerDay: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
          />
        </label>
        <label className="row">
          {tr("Questions per practice session", "每次練習的題數")}
          <select id="settings-session-size" value={(SESSION_SIZE_CHOICES as readonly number[]).includes(s.sessionSize) ? s.sessionSize : DEFAULT_SESSION_SIZE}
            onChange={(e) => updateSettings({ sessionSize: Number(e.target.value) })}>
            {SESSION_SIZE_CHOICES.map((n) => <option key={n} value={n}>{n === SESSION_SIZE_ALL ? tr('All', '全部') : String(n)}</option>)}
          </select>
        </label>
        <p className="note small">
          {tr("Practice and reviews take this many questions at a time. The rest wait for your next session.",
            "練習和複習每次最多出這麼多題，其餘的留到下一次。")}
        </p>
        <Check checked={s.lessonHearts} onChange={(v) => updateSettings({ lessonHearts: v })}>{tr("Hearts in lessons", "課程中使用愛心")}</Check>
        <Check checked={s.writeInLessons} onChange={(v) => updateSettings({ writeInLessons: v })}>{tr("Writing practice in lessons", "課程中練習寫字")}</Check>
        <Check checked={s.digitShortcuts} onChange={(v) => updateSettings({ digitShortcuts: v })}>{tr("Number keys answer questions (1, 2, 3…)", "用數字鍵作答（1、2、3…）")}</Check>
      </fieldset>
      <fieldset>
        <legend><h3 className="legend-h">{tr("Offline books", "離線課本")}</h3></legend>
        <OfflineBooksSettings />
      </fieldset>
    </>
  )
}

export function SoundPage() {
  const s = useSettings()
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(chineseVoices())
  const [calibration, setCalibration] = useState(() => loadVoiceProfile()?.recordings ?? 0)
  useEffect(() => {
    if (!('speechSynthesis' in window)) return
    const update = () => setVoices(chineseVoices())
    speechSynthesis.addEventListener('voiceschanged', update)
    return () => speechSynthesis.removeEventListener('voiceschanged', update)
  }, [])
  return (
    <>
      <fieldset>
        <legend><h3 className="legend-h">{tr("Sound", "聲音")}</h3></legend>
        <Check checked={s.autoplay} onChange={(v) => updateSettings({ autoplay: v })}>{tr("Play audio when the answer is shown", "顯示答案時播放聲音")}</Check>
        <Check checked={s.soundEffects} onChange={(v) => updateSettings({ soundEffects: v })}>{tr("Sound effects", "音效")}</Check>
        <Check checked={s.speakCorrect} onChange={(v) => updateSettings({ speakCorrect: v })}>{tr("Say the word or sentence after you answer", "作答後唸出單字或句子")}</Check>
        <Check checked={s.mixAudio} onChange={(v) => updateSettings({ mixAudio: v })}>{tr("Let other apps' audio keep playing", "讓其他 App 的聲音繼續播放")}</Check>
        <p className="note small">
          {tr("Music or a podcast keeps going while this app makes sound. On an iPhone this audio then follows the silent switch: with the switch on silent, this app is quiet too. Turn this off to play even when the phone is on silent.", "這個 App 發出聲音時，音樂或 Podcast 會繼續播放。在 iPhone 上，聲音會跟著靜音開關：開啟靜音時，這個 App 也會安靜。關掉這個選項，手機靜音時也會播放。")}
        </p>
      </fieldset>

      <fieldset>
        <legend><h3 className="legend-h">{tr("Voice", "語音")}</h3></legend>
        {voices.length ? (
          <label className="row">
            <select aria-label={tr('Voice', '語音')} value={s.voiceURI ?? ''} onChange={(e) => updateSettings({ voiceURI: e.target.value || null })}>
              <option value="">{tr("Automatic (prefers Taiwan)", "自動（優先使用台灣語音）")}</option>
              {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
            </select>
            <button className="secondary" onClick={() => speakText('你好，歡迎來臺灣。')}>{tr("Test", "試聽")}</button>
          </label>
        ) : (
          <p className="note">{tr("No Chinese voice found on this device. Words with recorded audio will still play.", "這台裝置上沒有中文語音。有錄音的單字還是可以播放。")}</p>
        )}
      </fieldset>

      <fieldset>
        <legend><h3 className="legend-h">{tr("Tone checking (Speaking)", "聲調檢查（口說）")}</h3></legend>
        {([
          ['relaxed', tr('Relaxed', '寬鬆'), tr('Accepts tones that are close', '接近的聲調也算對')],
          ['normal', tr('Normal', '一般'), tr('Recommended', '建議')],
          ['strict', tr('Strict', '嚴格'), tr('Only clear, accurate tones pass', '只有清楚、正確的聲調才算對')],
        ] as [Strictness, string, string][]).map(([value, label, help]) => (
          <label key={value} className="radio">
            <input type="radio" name="strictness" checked={s.toneStrictness === value} onChange={() => updateSettings({ toneStrictness: value })} />
            {label} <small className="muted">{help}</small>
          </label>
        ))}
        <Check checked={s.speakSentences} onChange={(v) => updateSettings({ speakSentences: v })}>{tr("Include full sentences in Speaking practice", "口說練習加入完整句子")}</Check>
        <Check checked={s.voiceWordCheck} onChange={(v) => updateSettings({ voiceWordCheck: v })}>
          {tr("Check words by voice (iPhone asks for speech-recognition permission and may play a sound)", "用語音檢查單字（iPhone 會要求語音辨識權限，可能會發出聲音）")}
        </Check>
        <p className="note small">
          {tr("Your browser's speech recognition checks that you said the right words, on top of the tone check. On an iPhone, starting it can play the system dictation sound, and in a home-screen app it is often unavailable, so it is off there by default; you can also turn it on with one tap on a speaking screen. With it off, your tones are still checked from the recording.", "除了聲調檢查，瀏覽器的語音辨識也會檢查你說的字對不對。在 iPhone 上，開始辨識時可能會播放系統的聽寫聲音，而且在主畫面 App 裡常常無法使用，所以預設是關閉的；你也可以在口說畫面上點一下打開。關閉時，還是會從錄音檢查你的聲調。")}
        </p>
        {/* The privacy note (it used to sit under every speaking result; there it is now behind the result's "?"). */}
        <p className="note small" data-testid="speech-privacy">
          {LESSON_SPEAK.online}{' '}{tr("The tone check itself runs on this device.", "聲調檢查本身是在這台裝置上進行的。")}
        </p>
        <p className="note">
          {calibration >= CALIBRATION_RECORDINGS
            ? tr(`Tuned to your voice from ${calibration} recordings.`, `已根據 ${calibration} 段錄音調整成你的聲音。`)
            : tr(`Learning your voice: ${calibration}/${CALIBRATION_RECORDINGS} recordings so far.`, `正在學習你的聲音：目前 ${calibration}/${CALIBRATION_RECORDINGS} 段錄音。`)}
          {' '}{tr("If someone else uses this device, reset it so the tone check learns their voice.", "如果別人也用這台裝置，請重設，讓聲調檢查學習他的聲音。")}
        </p>
        <button className="secondary" disabled={!calibration} onClick={() => { resetVoiceProfile(); setCalibration(0) }}>
          {tr("Reset voice calibration", "重設聲音校準")}
        </button>
      </fieldset>
    </>
  )
}

export function DisplayPage() {
  const s = useSettings()
  return (
    <>
      <fieldset>
        <legend><h3 className="legend-h">{tr("Pronunciation guide", "發音標示")}</h3></legend>
        {(['pinyin', 'zhuyin', 'both'] as ReadingMode[]).map((r) => (
          <label key={r} className="radio">
            <input type="radio" name="reading" checked={s.reading === r} onChange={() => updateSettings({ reading: r })} />
            {r === 'both' ? tr('Pinyin + Zhuyin', '拼音＋注音') : r === 'zhuyin' ? tr('Zhuyin (ㄅㄆㄇ)', '注音（ㄅㄆㄇ）') : tr('Pinyin', '拼音')}
          </label>
        ))}
        <Check checked={s.toneColors} onChange={(v) => updateSettings({ toneColors: v })}>{tr("Color syllables by tone", "依聲調為音節上色")}</Check>
        <div className="sample">
          <span lang="zh-TW">媽麻馬罵嗎</span>
          <Reading pinyin="mā má mǎ mà ma" />
        </div>
      </fieldset>
      <fieldset>
        <legend><h3 className="legend-h">{tr("Progress", "進度")}</h3></legend>
        <Check checked={s.showXp} onChange={(v) => updateSettings({ showXp: v })}>{tr("Show XP and levels", "顯示 XP 和等級")}</Check>
        <Check checked={s.showWeekly} disabled={!s.showXp} onChange={(v) => updateSettings({ showWeekly: v })}>{tr("Show weekly goal", "顯示每週目標")}</Check>
        <Check checked={s.showMastery} onChange={(v) => updateSettings({ showMastery: v })}>{tr("Show mastery", "顯示熟練度")}</Check>
      </fieldset>
      <p className="note small">{tr("The colors follow your phone or computer's light or dark setting.", '顏色會跟著手機或電腦的淺色或深色設定。')}</p>
    </>
  )
}

/** The interface language, a Settings page of its own (between Display and Your data). Each choice is written in its own language. */
export function LanguagePage() {
  const s = useSettings()
  return (
    <fieldset>
      <legend><h3 className="legend-h" lang="en">App language · <span lang="zh-TW">介面語言</span></h3></legend>
      {UI_LANGS.map((l) => (
        <label key={l.id} className="radio" lang={l.id === 'en' ? 'en' : 'zh-TW'}>
          <input type="radio" name="ui-lang" checked={(s.uiLang ?? 'en') === l.id} data-ui-lang={l.id} onChange={() => switchUiLang(l.id)} />
          {l.label}
        </label>
      ))}
      <p className="note small">{tr('Every menu, button and message switches language and the app restarts. Lesson content, and the nicknames and group names people choose, stay as they are.', '所有選單、按鈕和訊息都會換成這個語言，App 會重新開啟。課程內容，以及大家取的暱稱和群組名稱，都不會改變。')}</p>
    </fieldset>
  )
}

/** Saves the interface language and restarts the app in it (labels are chosen when the app starts). */
function switchUiLang(lang: UiLang) {
  if (lang === LANG) { updateSettings({ uiLang: lang }); return }
  updateSettings({ uiLang: lang })
  window.location.reload()
}

/** Backup, restore and reset. The two confirmations scroll into view and take focus (accessibility fixes A02). */
export function DataPage() {
  const auth = useAuth()
  const signedIn = auth.config.accounts && auth.status === 'signed-in'
  const exportData = downloadBackup
  const downloadLabel = tr('Download a backup', '下載備份')
  const [restore, setRestore] = useState<{ backup: Backup; summary: BackupSummary } | { error: string } | null>(null)
  const chooseBackup = async (file: File | undefined) => {
    if (!file) return
    try { setRestore(await readBackupFile(file)) } catch (e) {
      setRestore({ error: e instanceof BackupError ? e.message : SYSTEM.readFileFailed })
    }
  }
  const confirmRestore = async () => {
    if (!restore || 'error' in restore) return
    await restoreBackup(restore.backup)
    location.reload()
  }
  const [askReset, setAskReset] = useState(false)
  const resetBtn = useRef<HTMLButtonElement>(null)
  const restoreInput = useRef<HTMLInputElement>(null)
  const resetHead = useRef<HTMLHeadingElement>(null)
  const restoreHead = useRef<HTMLHeadingElement>(null)
  const restoreErr = useRef<HTMLParagraphElement>(null)

  // Bring a confirmation into view and move focus to its heading (so a screen reader announces the dialog),
  // instead of leaving the user looking at a page where nothing seems to happen.
  const restoreOpen = !!restore && 'backup' in restore
  const restoreFailed = !!restore && 'error' in restore
  useEffect(() => {
    const el = askReset ? resetHead.current : restoreOpen ? restoreHead.current : restoreFailed ? restoreErr.current : null
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
    if (el !== restoreErr.current) el.focus({ preventScroll: true }) // the error is a role="alert": announced, no focus needed
  }, [askReset, restoreOpen, restoreFailed, restore])
  const [resetError, setResetError] = useState('')
  const finishReset = async (choice?: ResetChoice) => {
    const plan = resetPlan(signedIn, choice)
    setResetError('')
    let epoch: number | undefined
    if (plan.eraseCloud) {
      const res = await resetCloud()
      if (!res.ok) {
        setResetError(tr("Couldn't reach your account, so nothing was erased. Check your connection and try again.", '無法連上你的帳號，所以什麼都沒有清除。請檢查網路連線後再試一次。'))
        return
      }
      epoch = res.epoch
    }
    await clearProgress({ cloudEpoch: epoch })
    location.reload()
  }
  const resetProgress = async () => {
    if (resetPlan(signedIn).askCloud) { setAskReset(true); return }
    if (!confirm(tr('Delete all your progress on this device? This cannot be undone.', '要刪除這台裝置上的所有進度嗎？刪除後無法復原。'))) return
    await finishReset()
  }

  return (
    <>
      <fieldset>
        <legend><h3 className="legend-h">{tr('Backup', '備份')}</h3></legend>
        <p className="note">{tr('A backup file holds your progress, answer history, streak, lesson progress and settings. Restore it on this or another device.', '備份檔包含你的進度、作答紀錄、連續天數、課程進度和設定。可以在這台或其他裝置上還原。')}</p>
        <div className="buttons">
          <button className="secondary" onClick={exportData}>{downloadLabel}</button>
          <label className="secondary file-button">
            {tr('Restore from a backup', '從備份還原')}
            <input ref={restoreInput} type="file" accept=".json,application/json" onChange={(e) => { chooseBackup(e.target.files?.[0]); e.target.value = '' }} />
          </label>
        </div>
        {restore && 'error' in restore && (
          <p className="note error-text" role="alert" ref={restoreErr}>{restore.error}</p>
        )}
        {restore && 'backup' in restore && (
          <div className="restore-confirm" role="dialog" aria-labelledby="restore-h">
            <h3 id="restore-h" tabIndex={-1} ref={restoreHead}>{SYSTEM.restoreThis}</h3>
            {isZh ? <p>{backupSummaryZh(restore.summary, { days: true, dateOnly: false })}</p> : <p>
              {restore.summary.exportedAt ? <>Saved {restore.summary.exportedAt.toLocaleString()}. </> : null}
              {restore.summary.cards.toLocaleString()} cards, {restore.summary.answers.toLocaleString()} answers,
              {' '}{restore.summary.days.toLocaleString()} practice day{restore.summary.days === 1 ? '' : 's'}
              {restore.summary.lessons > 0 ? <>, {restore.summary.lessons.toLocaleString()} lesson{restore.summary.lessons === 1 ? '' : 's'} completed</> : null}.
            </p>}
            {restore.summary.rebuiltDays && <p className="note small">{tr('This older backup has no streak history; it will be rebuilt from the answers.', '這個較舊的備份沒有連續天數紀錄；會根據作答紀錄重新建立。')}</p>}
            <p className="note"><strong>{tr('This replaces all progress on this device, including lesson progress.', '這會取代這台裝置上的所有進度，包括課程進度。')}</strong></p>
            {signedIn && <p className="note">{tr('Your account will be updated with the restored data (nothing in the cloud is deleted).', '你的帳號會用還原的資料更新（雲端的資料不會被刪除）。')}</p>}
            <div className="buttons">
              <button className="danger" onClick={confirmRestore}>{tr('Replace my progress', '取代我的進度')}</button>
              <button className="secondary" onClick={exportData}>{tr('Back up this device first', '先備份這台裝置')}</button>
              <button className="secondary" onClick={() => { setRestore(null); restoreInput.current?.focus() }}>{SYSTEM.cancel}</button>
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="settings-danger">
        <legend><h3 className="legend-h">{tr('Reset', '重設')}</h3></legend>
        <p className="note">{tr('Erases your progress on this device. Download a backup first if you might want it back.', '清除這台裝置上的進度。如果之後可能還想要，請先下載備份。')}</p>
        <div className="buttons">
          <button className="danger" ref={resetBtn} onClick={resetProgress}>{tr('Reset progress', '重設進度')}</button>
        </div>
        {askReset && (
          <div className="restore-confirm" role="dialog" aria-labelledby="reset-h">
            <h3 id="reset-h" tabIndex={-1} ref={resetHead}>{tr('Reset your progress?', '要重設你的進度嗎？')}</h3>
            <p>{tr('This erases the progress on this device. It cannot be undone. Also erase the cloud copy?', '這會清除這台裝置上的進度，而且無法復原。也要清除雲端的備份嗎？')}</p>
            <p className="note small">{tr('If you keep the cloud copy, it will sync back to this device on the next sync, unless you sign out first.', '如果保留雲端的備份，下次同步時它會回到這台裝置上，除非你先登出。')}</p>
            {resetError && <p className="note error-text" role="alert">{resetError}</p>}
            <div className="buttons">
              <button className="danger" onClick={() => finishReset('cloud-too')}>{tr('Erase this device and the cloud copy', '清除這台裝置和雲端的備份')}</button>
              <button className="danger" onClick={() => finishReset('this-device-only')}>{tr('Erase this device only', '只清除這台裝置')}</button>
              <button className="secondary" onClick={() => { setAskReset(false); resetBtn.current?.focus() }}>{SYSTEM.cancel}</button>
            </div>
          </div>
        )}
      </fieldset>
    </>
  )
}

export function HelpPage({ onOpenHelp, onOpenTeachers, accountsOn }: { onOpenHelp?: () => void; onOpenTeachers?: () => void; accountsOn?: boolean }) {
  return (
    <>
      <ul className="settings-rows settings-actions">
        {onOpenHelp && (
          <li>
            <button type="button" className="settings-row" onClick={onOpenHelp}>
              <span className="settings-row-text"><span className="settings-row-title">{tr("Help and guides", "說明與教學")}</span><span className="settings-row-sub">{tr("Short videos and step-by-step guides", "短影片和一步一步的教學")}</span></span>
              <span className="settings-chev" aria-hidden="true">›</span>
            </button>
          </li>
        )}
        {onOpenTeachers && accountsOn && (
          <li>
            <button type="button" className="settings-row" onClick={onOpenTeachers}>
              <span className="settings-row-text"><span className="settings-row-title">{tr("For teachers", "給老師")}</span><span className="settings-row-sub">{tr("How to create a class group and get teacher access", "如何建立班級群組和取得老師權限")}</span></span>
              <span className="settings-chev" aria-hidden="true">›</span>
            </button>
          </li>
        )}
        <li>
          <ReplayIntro className="settings-row">
            <span className="settings-row-text"><span className="settings-row-title">{tr("Replay the intro", "重看介紹")}</span><span className="settings-row-sub">{tr("See the three welcome screens again", "再看一次三個歡迎畫面")}</span></span>
            <span className="settings-chev" aria-hidden="true">›</span>
          </ReplayIntro>
        </li>
      </ul>
      <fieldset>
        <legend><h3 className="legend-h">{tr('About', '關於')}</h3></legend>
        <AboutSection />
      </fieldset>
      <fieldset>
        <legend><h3 className="legend-h">{tr('Credits', '致謝')}</h3></legend>
        <Credits />
      </fieldset>
    </>
  )
}
