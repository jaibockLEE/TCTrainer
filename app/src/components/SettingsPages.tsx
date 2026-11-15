import { useEffect, useRef, useState, type ReactNode } from 'react'
import { chineseVoices, speakText } from '../lib/audio'
import { BackupError, downloadBackup, readBackupFile, restoreBackup, type Backup, type BackupSummary } from '../lib/backup'
import { useAuth } from '../lib/auth'
import { clearProgress, resetCloud, resetPlan, type ResetChoice } from '../lib/sync'
import { DAILY_GOALS, DEFAULT_GOAL, REVIEW_CAP } from '../lib/goal'
import { settingsTitle, type SettingsPage } from '../lib/labels'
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
        <button type="button" className="secondary settings-back" onClick={onBack}><span aria-hidden="true">‹ </span>Back to Settings</button>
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
        <legend><h3 className="legend-h">Daily goal</h3></legend>
        <label className="row">
          Daily goal
          <select id="settings-daily-goal" value={s.dailyGoal ?? DEFAULT_GOAL} onChange={(e) => updateSettings({ dailyGoal: Number(e.target.value) })}>
            {DAILY_GOALS.map((g) => <option key={g} value={g}>{g} answers a day</option>)}
          </select>
        </label>
        <p className="note small">
          A day is complete, and counts toward your streak, when you've done the reviews that are due
          (or {REVIEW_CAP} of them), Speaking or Writing practice, and your daily number of answers.
        </p>
      </fieldset>
      <fieldset>
        <legend><h3 className="legend-h">Weekly goal</h3></legend>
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
        <legend><h3 className="legend-h">Lessons</h3></legend>
        <label className="row">
          New words per day
          <input
            type="number" min={0} max={100} value={s.newPerDay}
            onChange={(e) => updateSettings({ newPerDay: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
          />
        </label>
        <Check checked={s.lessonHearts} onChange={(v) => updateSettings({ lessonHearts: v })}>Hearts in lessons</Check>
        <Check checked={s.writeInLessons} onChange={(v) => updateSettings({ writeInLessons: v })}>Writing practice in lessons</Check>
        <Check checked={s.digitShortcuts} onChange={(v) => updateSettings({ digitShortcuts: v })}>Number keys answer questions (1, 2, 3…)</Check>
      </fieldset>
      <fieldset>
        <legend><h3 className="legend-h">Offline books</h3></legend>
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
        <legend><h3 className="legend-h">Sound</h3></legend>
        <Check checked={s.autoplay} onChange={(v) => updateSettings({ autoplay: v })}>Play audio when the answer is shown</Check>
        <Check checked={s.soundEffects} onChange={(v) => updateSettings({ soundEffects: v })}>Sound effects</Check>
        <Check checked={s.speakCorrect} onChange={(v) => updateSettings({ speakCorrect: v })}>Say the word or sentence after you answer</Check>
        <Check checked={s.mixAudio} onChange={(v) => updateSettings({ mixAudio: v })}>Let other apps' audio keep playing</Check>
        <p className="note small">
          Music or a podcast keeps going while this app makes sound. On an iPhone this audio then follows the
          silent switch: with the switch on silent, this app is quiet too. Turn this off to play even when the phone is on silent.
        </p>
      </fieldset>

      <fieldset>
        <legend><h3 className="legend-h">Voice</h3></legend>
        {voices.length ? (
          <label className="row">
            <select aria-label="Voice" value={s.voiceURI ?? ''} onChange={(e) => updateSettings({ voiceURI: e.target.value || null })}>
              <option value="">Automatic (prefers Taiwan)</option>
              {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{v.name} ({v.lang})</option>)}
            </select>
            <button className="secondary" onClick={() => speakText('你好，歡迎來臺灣。')}>Test</button>
          </label>
        ) : (
          <p className="note">No Chinese voice found on this device. Words with recorded audio will still play.</p>
        )}
      </fieldset>

      <fieldset>
        <legend><h3 className="legend-h">Tone checking (Speaking)</h3></legend>
        {([
          ['relaxed', 'Relaxed', 'Accepts tones that are close'],
          ['normal', 'Normal', 'Recommended'],
          ['strict', 'Strict', 'Only clear, accurate tones pass'],
        ] as [Strictness, string, string][]).map(([value, label, help]) => (
          <label key={value} className="radio">
            <input type="radio" name="strictness" checked={s.toneStrictness === value} onChange={() => updateSettings({ toneStrictness: value })} />
            {label} <small className="muted">{help}</small>
          </label>
        ))}
        <Check checked={s.speakSentences} onChange={(v) => updateSettings({ speakSentences: v })}>Include full sentences in Speaking practice</Check>
        <Check checked={s.voiceWordCheck} onChange={(v) => updateSettings({ voiceWordCheck: v })}>
          Check words by voice (iPhone asks for speech-recognition permission and may play a sound)
        </Check>
        <p className="note small">
          Your browser's speech recognition checks that you said the right words, on top of the tone check.
          On an iPhone, starting it can play the system dictation sound, and in a home-screen app it is
          often unavailable, so it is off there by default; you can also turn it on with one tap on a speaking screen. With it off, your tones are still checked from the recording.
        </p>
        <p className="note">
          {calibration >= CALIBRATION_RECORDINGS
            ? `Tuned to your voice from ${calibration} recordings.`
            : `Learning your voice: ${calibration}/${CALIBRATION_RECORDINGS} recordings so far.`}
          {' '}If someone else uses this device, reset it so the tone check learns their voice.
        </p>
        <button className="secondary" disabled={!calibration} onClick={() => { resetVoiceProfile(); setCalibration(0) }}>
          Reset voice calibration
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
        <legend><h3 className="legend-h">Pronunciation guide</h3></legend>
        {(['pinyin', 'zhuyin', 'both'] as ReadingMode[]).map((r) => (
          <label key={r} className="radio">
            <input type="radio" name="reading" checked={s.reading === r} onChange={() => updateSettings({ reading: r })} />
            {r === 'both' ? 'Pinyin + Zhuyin' : r === 'zhuyin' ? 'Zhuyin (ㄅㄆㄇ)' : 'Pinyin'}
          </label>
        ))}
        <Check checked={s.toneColors} onChange={(v) => updateSettings({ toneColors: v })}>Color syllables by tone</Check>
        <div className="sample">
          <span lang="zh-TW">媽麻馬罵嗎</span>
          <Reading pinyin="mā má mǎ mà ma" />
        </div>
      </fieldset>
      <fieldset>
        <legend><h3 className="legend-h">Progress</h3></legend>
        <Check checked={s.showXp} onChange={(v) => updateSettings({ showXp: v })}>Show XP and levels</Check>
        <Check checked={s.showWeekly} disabled={!s.showXp} onChange={(v) => updateSettings({ showWeekly: v })}>Show weekly goal</Check>
        <Check checked={s.showMastery} onChange={(v) => updateSettings({ showMastery: v })}>Show mastery</Check>
      </fieldset>
      <p className="note small">The colors follow your phone or computer's light or dark setting.</p>
    </>
  )
}

/** Backup, restore and reset. The two confirmations scroll into view and take focus (accessibility fixes A02). */
export function DataPage() {
  const auth = useAuth()
  const signedIn = auth.config.accounts && auth.status === 'signed-in'
  const exportData = downloadBackup
  const [restore, setRestore] = useState<{ backup: Backup; summary: BackupSummary } | { error: string } | null>(null)
  const chooseBackup = async (file: File | undefined) => {
    if (!file) return
    try { setRestore(await readBackupFile(file)) } catch (e) {
      setRestore({ error: e instanceof BackupError ? e.message : "Couldn't read that file." })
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
        setResetError("Couldn't reach your account, so nothing was erased. Check your connection and try again.")
        return
      }
      epoch = res.epoch
    }
    await clearProgress({ cloudEpoch: epoch })
    location.reload()
  }
  const resetProgress = async () => {
    if (resetPlan(signedIn).askCloud) { setAskReset(true); return }
    if (!confirm('Delete all your progress on this device? This cannot be undone.')) return
    await finishReset()
  }

  return (
    <>
      <fieldset>
        <legend><h3 className="legend-h">Backup</h3></legend>
        <p className="note">A backup file holds your progress, answer history, streak, lesson progress and settings. Restore it on this or another device.</p>
        <div className="buttons">
          <button className="secondary" onClick={exportData}>Download a backup</button>
          <label className="secondary file-button">
            Restore from a backup
            <input ref={restoreInput} type="file" accept=".json,application/json" onChange={(e) => { chooseBackup(e.target.files?.[0]); e.target.value = '' }} />
          </label>
        </div>
        {restore && 'error' in restore && (
          <p className="note error-text" role="alert" ref={restoreErr}>{restore.error}</p>
        )}
        {restore && 'backup' in restore && (
          <div className="restore-confirm" role="dialog" aria-labelledby="restore-h">
            <h3 id="restore-h" tabIndex={-1} ref={restoreHead}>Restore this backup?</h3>
            <p>
              {restore.summary.exportedAt ? <>Saved {restore.summary.exportedAt.toLocaleString()}. </> : null}
              {restore.summary.cards.toLocaleString()} cards, {restore.summary.answers.toLocaleString()} answers,
              {' '}{restore.summary.days.toLocaleString()} practice day{restore.summary.days === 1 ? '' : 's'}
              {restore.summary.lessons > 0 ? <>, {restore.summary.lessons.toLocaleString()} lesson{restore.summary.lessons === 1 ? '' : 's'} completed</> : null}.
            </p>
            {restore.summary.rebuiltDays && <p className="note small">This older backup has no streak history; it will be rebuilt from the answers.</p>}
            <p className="note"><strong>This replaces all progress on this device, including lesson progress.</strong></p>
            {signedIn && <p className="note">Your account will be updated with the restored data (nothing in the cloud is deleted).</p>}
            <div className="buttons">
              <button className="danger" onClick={confirmRestore}>Replace my progress</button>
              <button className="secondary" onClick={exportData}>Back up this device first</button>
              <button className="secondary" onClick={() => { setRestore(null); restoreInput.current?.focus() }}>Cancel</button>
            </div>
          </div>
        )}
      </fieldset>

      <fieldset className="settings-danger">
        <legend><h3 className="legend-h">Reset</h3></legend>
        <p className="note">Erases your progress on this device. Download a backup first if you might want it back.</p>
        <div className="buttons">
          <button className="danger" ref={resetBtn} onClick={resetProgress}>Reset progress</button>
        </div>
        {askReset && (
          <div className="restore-confirm" role="dialog" aria-labelledby="reset-h">
            <h3 id="reset-h" tabIndex={-1} ref={resetHead}>Reset your progress?</h3>
            <p>This erases the progress on this device. It cannot be undone. Also erase the cloud copy?</p>
            <p className="note small">If you keep the cloud copy, it will sync back to this device on the next sync, unless you sign out first.</p>
            {resetError && <p className="note error-text" role="alert">{resetError}</p>}
            <div className="buttons">
              <button className="danger" onClick={() => finishReset('cloud-too')}>Erase this device and the cloud copy</button>
              <button className="danger" onClick={() => finishReset('this-device-only')}>Erase this device only</button>
              <button className="secondary" onClick={() => { setAskReset(false); resetBtn.current?.focus() }}>Cancel</button>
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
              <span className="settings-row-text"><span className="settings-row-title">Help and guides</span><span className="settings-row-sub">Short videos and step-by-step guides</span></span>
              <span className="settings-chev" aria-hidden="true">›</span>
            </button>
          </li>
        )}
        {onOpenTeachers && accountsOn && (
          <li>
            <button type="button" className="settings-row" onClick={onOpenTeachers}>
              <span className="settings-row-text"><span className="settings-row-title">For teachers</span><span className="settings-row-sub">How to create a class group and get teacher access</span></span>
              <span className="settings-chev" aria-hidden="true">›</span>
            </button>
          </li>
        )}
        <li>
          <ReplayIntro className="settings-row">
            <span className="settings-row-text"><span className="settings-row-title">Replay the intro</span><span className="settings-row-sub">See the three welcome screens again</span></span>
            <span className="settings-chev" aria-hidden="true">›</span>
          </ReplayIntro>
        </li>
      </ul>
      <fieldset>
        <legend><h3 className="legend-h">About</h3></legend>
        <AboutSection />
      </fieldset>
      <fieldset>
        <legend><h3 className="legend-h">Credits</h3></legend>
        <Credits />
      </fieldset>
    </>
  )
}
