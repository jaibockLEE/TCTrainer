import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { BackupError, readBackupFile, restoreBackup, type Backup, type BackupSummary } from '../lib/backup'
import { isZh, tr } from '../lib/i18n'
import { introStepCount } from '../lib/intro'
import { backupSummaryZh, SYSTEM } from '../lib/l10n/system'
import { TEACHER_ACCESS } from '../lib/labels'
import type { LandingChoice } from '../lib/landing'
import { SignIn } from './AccountPanel'
import './account.css'
import './landing.css'
import './onboarding.css'

// The first-launch intro: three plain steps (what it is, how a lesson works, an optional account), a choice screen,
// the short invite screen, and "Welcome back" for people arriving on a new address. LandingGate (Landing.tsx) decides
// WHEN to show it and what to remember; this file is only the screens. Sign-in is the existing SignIn form.

type Screen =
  | { k: 'step'; n: number }
  | { k: 'choice' }
  | { k: 'signin'; back: Screen }
  | { k: 'welcome' }
  | { k: 'invite' }

export interface OnboardingProps {
  /** first: the real thing (ends in a choice). replay: from Help, steps only, remembers nothing. */
  mode: 'first' | 'replay'
  /** The server has accounts on (step 3 and sign-in exist). */
  accounts: boolean
  /** The browser reports a connection; signing in needs one. */
  online: boolean
  /** A group invite is waiting: start on the short invite screen. */
  invited?: boolean
  /** The learner chose: 'skipped' = continue without an account, 'signed-in' = signed in on a screen here. */
  onChoose?: (c: LandingChoice, then?: 'help' | 'teachers') => void
  /** A backup was restored (the app reloads afterwards). */
  onRestored?: () => void
  /** Replay only: leave the intro. */
  onExit?: () => void
}

/** Moves focus to its heading when a screen appears, so a screen reader announces the new screen. */
function Heading({ id, children, describedBy, compact }: { id: string; children: ReactNode; describedBy?: string; compact?: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => { ref.current?.focus({ preventScroll: true }) }, [])
  return <h1 id={id} className={compact ? 'ob-h compact' : 'ob-h'} tabIndex={-1} ref={ref} aria-describedby={describedBy}>{children}</h1>
}

function Brand() { return <span className="ob-brand"><span className="brand-mark">TC</span> Trainer</span> }

function Dots({ n, total }: { n: number; total: number }) {
  // Decoration only: the visible "Step n of m" text carries the information.
  return <div className="ob-dots" aria-hidden="true">{Array.from({ length: total }, (_, i) => <i key={i} className={i === n - 1 ? 'on' : ''} />)}</div>
}

export function Onboarding({ mode, accounts, online, invited = false, onChoose, onRestored, onExit }: OnboardingProps) {
  const [screen, setScreen] = useState<Screen>(() => (invited && mode === 'first' ? { k: 'invite' } : { k: 'step', n: 1 }))
  // Set when the steps were opened from the invite screen: they end back there, not at the choice screen.
  const [fromInvite, setFromInvite] = useState(false)
  const replay = mode === 'replay'
  const canSignIn = accounts && online
  const total = introStepCount(accounts)

  const choose = (c: LandingChoice, then?: 'help' | 'teachers') => onChoose?.(c, then)
  const toChoice = () => setScreen({ k: 'choice' })
  const afterSteps = () => {
    if (replay) onExit?.()
    else if (fromInvite) { setFromInvite(false); setScreen({ k: 'invite' }) }
    else toChoice()
  }
  const goStep = (n: number) => setScreen({ k: 'step', n })

  const onKeyDown = (e: KeyboardEvent) => { if (replay && e.key === 'Escape') { e.stopPropagation(); onExit?.() } }
  const shell = (labelId: string, body: ReactNode, data: string) => replay ? (
    <div className="ob-overlay" key={data} onKeyDown={onKeyDown}>
      <div className="landing ob" role="dialog" aria-modal="true" aria-labelledby={labelId} data-screen={data}>{body}</div>
    </div>
  ) : (
    <main className="landing ob" key={data} aria-labelledby={labelId} data-screen={data}>{body}</main>
  )
  const backBtn = (onClick: () => void) => (
    <div className="ob-top"><button type="button" className="ob-back" onClick={onClick}><span aria-hidden="true">&lsaquo;</span> {SYSTEM.back}</button></div>
  )

  // ---- steps ------------------------------------------------------------------------------------------------
  if (screen.k === 'step') {
    const n = Math.min(screen.n, total)
    const last = n === total
    const showBack = n > 1 || fromInvite
    const next = tr('Next', '下一步')
    const nextLabel = last ? (replay ? tr('Done', '完成') : fromInvite ? tr('Back to sign in', '回到登入') : next) : next
    const back = () => { if (n > 1) goStep(n - 1); else { setFromInvite(false); setScreen({ k: 'invite' }) } }
    return shell('ob-h', (
      <>
        <div className="ob-top">
          <Brand />
          <button type="button" className="ob-link" onClick={afterSteps}>{tr('Skip', '略過')}</button>
        </div>
        <p className="ob-stepno" id="ob-step">{tr(`Step ${n} of ${total}`, `第 ${n} 步，共 ${total} 步`)}</p>
        {n === 1 && (
          <>
            <div className="ob-hero" aria-hidden="true">
              <div className="ob-card">
                <div className="ob-hanzi" lang="zh-TW">你好</div>
                <div className="ob-py">nǐ hǎo</div>
                <div>Hello</div>
              </div>
            </div>
            <Heading id="ob-h" describedBy="ob-step">{tr('Learn Traditional Chinese, a little each day', '每天一點點，學會繁體中文')}</Heading>
            <p className="ob-lead">{tr('Short lessons that teach you to understand, read, write and say real words.', '簡短的課程，教你聽懂、讀、寫、說真正用得到的字詞。')}</p>
            <p className="ob-lead">{tr('It is free. Once you save a book, it works without internet.', '完全免費。儲存課本後，沒有網路也能用。')}</p>
          </>
        )}
        {n === 2 && (
          <>
            <Heading id="ob-h" describedBy="ob-step">{tr('How a lesson works', '課程怎麼進行')}</Heading>
            <p className="ob-lead">{tr('Each lesson takes about 10 minutes. You do four things:', '每一課大約 10 分鐘，你會做四件事：')}</p>
            <ul className="ob-rows">
              <li><span className="ob-glyph" lang="zh-TW" aria-hidden="true">聽</span><span><b>{tr('Listen', '聽')}</b><small>{tr('Hear a word or a sentence.', '聽一個詞或一個句子。')}</small></span></li>
              <li><span className="ob-glyph" lang="zh-TW" aria-hidden="true">點</span><span><b>{tr('Tap', '點')}</b><small>{tr('Tap the right answer.', '點選正確的答案。')}</small></span></li>
              <li><span className="ob-glyph" lang="zh-TW" aria-hidden="true">寫</span><span><b>{tr('Write', '寫')}</b><small>{tr('Type or build the word.', '打字或拼出這個詞。')}</small></span></li>
              <li><span className="ob-glyph" lang="zh-TW" aria-hidden="true">說</span><span><b>{tr('Speak', '說')}</b><small>{tr('Say it out loud (optional).', '大聲說出來（可以不做）。')}</small></span></li>
            </ul>
            <p className="ob-small">{tr('Wrong answer? No problem. Missed words come back later.', '答錯了？沒關係。答錯的字之後會再出現。')}</p>
          </>
        )}
        {n === 3 && (
          <>
            <Heading id="ob-h" describedBy="ob-step">{tr('An account is optional', '帳號不是必要的')}</Heading>
            <p className="ob-lead">{tr('You can use everything without one. A free account lets you:', '沒有帳號也能使用所有功能。免費帳號可以讓你：')}</p>
            <ul className="ob-rows">
              <li><span className="ob-glyph" aria-hidden="true">&#8644;</span><span><b>{tr('Keep your progress', '保存你的進度')}</b><small>{tr('On your phone, tablet and computer.', '在手機、平板和電腦上都能用。')}</small></span></li>
              <li><span className="ob-glyph" aria-hidden="true">&#9786;</span><span><b>{tr('Join a class group', '加入班級群組')}</b><small>{tr('If your teacher gave you a code or link.', '如果老師給了你代碼或連結。')}</small></span></li>
            </ul>
            <p className="ob-small">{tr('We only use your email to send you a sign-in code.', '我們只會用你的電子郵件寄登入驗證碼給你。')}</p>
          </>
        )}
        <div className="ob-grow" />
        <Dots n={n} total={total} />
        <div className={showBack ? 'ob-btns two' : 'ob-btns'}>
          {showBack && <button type="button" className="secondary" onClick={back}>{SYSTEM.back}</button>}
          <button type="button" className="primary" onClick={() => (last ? afterSteps() : goStep(n + 1))}>{nextLabel}</button>
        </div>
        {n === 1 && !replay && !fromInvite && (
          <p className="ob-center">{tr('Already use TC Trainer? ', '已經在用 TC Trainer 了嗎？')}<button type="button" className="ob-link" onClick={() => setScreen({ k: 'welcome' })}>{canSignIn ? tr('Restore or sign in', '還原或登入') : tr('Restore a backup', '還原備份')}</button></p>
        )}
      </>
    ), `step-${n}`)
  }

  // ---- choice -----------------------------------------------------------------------------------------------
  if (screen.k === 'choice') {
    return shell('ob-h', (
      <>
        <div className="ob-top"><Brand /></div>
        <Heading id="ob-h">{tr('How do you want to start?', '你想怎麼開始？')}</Heading>
        <p className="ob-lead">
          {canSignIn ? tr('You can add an account later in Settings, under Account.', '你之後可以在「設定」的「帳號」裡加入帳號。')
            : accounts ? tr('You seem to be offline, so signing in is not available right now. You can add an account later in Settings, under Account.', '你好像離線了，所以現在無法登入。你之後可以在「設定」的「帳號」裡加入帳號。')
            : tr('TC Trainer works fully on this device. Your progress is saved here.', 'TC Trainer 在這台裝置上就能完整使用。你的進度會存在這裡。')}
        </p>
        <div className="ob-grow" />
        <div className="ob-btns">
          <button type="button" className="primary ob-big" onClick={() => choose('skipped')}>{canSignIn ? tr('Continue without an account', '不用帳號，直接開始') : tr('Start', '開始')}</button>
          {canSignIn && <button type="button" className="secondary ob-big" onClick={() => setScreen({ k: 'signin', back: screen })}>{SYSTEM.signInWithEmail}</button>}
          <button type="button" className="ob-link landing-help" onClick={() => choose('skipped', 'help')}>{tr('Help and guides', '說明與教學')}</button>
          {accounts && <button type="button" className="ob-link landing-help landing-teachers" onClick={() => choose('skipped', 'teachers')}>{TEACHER_ACCESS.introLink}</button>}
        </div>
        {canSignIn && <p className="ob-center">{tr('Accounts are for ages 13 and up.', '帳號適用於 13 歲以上。')}</p>}
      </>
    ), 'choice')
  }

  // ---- sign in (the existing form on its own screen) -----------------------------------------------------------
  if (screen.k === 'signin') {
    const to = screen.back
    return shell('ob-h', (
      <>
        {backBtn(() => setScreen(to))}
        <Heading id="ob-h">{SYSTEM.signInWithEmail}</Heading>
        <p className="ob-small">{tr('We only use your email to send you a sign-in code. Accounts are for ages 13 and up; we will ask you to confirm that when you sign in.', '我們只會用你的電子郵件寄登入驗證碼給你。帳號適用於 13 歲以上；登入時我們會請你確認。')}</p>
        <div className="account landing-signin"><SignIn onDone={() => choose('signed-in')} /></div>
      </>
    ), 'signin')
  }

  // ---- welcome back -----------------------------------------------------------------------------------------------
  if (screen.k === 'welcome') {
    return shell('ob-h', <WelcomeBack canSignIn={canSignIn} back={backBtn(() => goStep(1))} onSignIn={() => setScreen({ k: 'signin', back: screen })} onFresh={toChoice} onRestored={() => onRestored?.()} />, 'welcome-back')
  }

  // ---- invite arrival -----------------------------------------------------------------------------------------------
  return shell('ob-h', (
    <>
      <div className="ob-top"><Brand /></div>
      <Heading id="ob-h">{tr('Welcome to TC Trainer', '歡迎來到 TC Trainer')}</Heading>
      {/* Deliberately generic: the group's name is not revealed before the learner has signed in. */}
      <div className="landing-invite" role="status">
        <p><strong>{tr("You've been invited to join a group.", '你受邀加入一個群組。')}</strong></p>
        <p>{tr('Sign in or make a free account below, then you can join with one tap.', '請在下面登入或建立免費帳號，之後點一下就能加入。')}</p>
      </div>
      <div className="account landing-signin"><SignIn onDone={() => choose('signed-in')} /></div>
      <div className="ob-btns ob-skipnow">
        <button type="button" className="secondary" onClick={() => choose('skipped')}>{tr('Not now, continue without an account', '以後再說，不用帳號直接開始')}</button>
      </div>
      <p className="ob-center">{tr('New here? ', '第一次來嗎？')}<button type="button" className="ob-link" onClick={() => { setFromInvite(true); goStep(1) }}>{tr('See how TC Trainer works (1 minute)', '看看 TC Trainer 怎麼用（1 分鐘）')}</button></p>
      <p className="ob-center">{tr('Your invite link stays saved for a week.', '你的邀請連結會保存一週。')}</p>
    </>
  ), 'invite')
}

type Picked = { backup: Backup; summary: BackupSummary } | { error: string } | null

function WelcomeBack({ canSignIn, back, onSignIn, onFresh, onRestored }: {
  canSignIn: boolean; back: ReactNode; onSignIn: () => void; onFresh: () => void; onRestored: () => void
}) {
  const [picked, setPicked] = useState<Picked>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const confirmHead = useRef<HTMLHeadingElement>(null)
  const ready = !!picked && 'backup' in picked
  useEffect(() => { if (ready) confirmHead.current?.focus({ preventScroll: true }) }, [ready])

  const choose = async (file: File | undefined) => {
    if (!file) return
    try { setPicked(await readBackupFile(file)) } catch (e) { setPicked({ error: e instanceof BackupError ? e.message : SYSTEM.readFileFailed }) }
  }
  const restore = async () => {
    if (!picked || 'error' in picked || busy) return
    setBusy(true)
    try { await restoreBackup(picked.backup); onRestored() } catch { setBusy(false); setPicked({ error: tr("Couldn't restore that file. Nothing was changed.", '無法還原這個檔案。什麼都沒有改變。') }) }
  }
  const pick = <input ref={input} type="file" accept=".json,application/json" hidden onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = '' }} />
  const restoreFile = tr('Restore a backup file', '還原備份檔')

  return (
    <>
      {back}
      <Heading id="ob-h">{tr('Welcome back', '歡迎回來')}</Heading>
      <p className="ob-lead">{tr('Bring your progress with you. Pick the one that fits.', '把你的進度帶過來。選一個適合你的方式。')}</p>
      <ul className="ob-rows">
        {canSignIn && <li><span className="ob-glyph" aria-hidden="true">&#9993;</span><span><b>{SYSTEM.signInWithEmail}</b><small>{tr('Your progress comes back from your account.', '你的進度會從帳號回來。')}</small></span></li>}
        <li><span className="ob-glyph" aria-hidden="true">&#128190;</span><span><b>{restoreFile}</b><small>{tr('The file you saved with Download a backup.', '就是你用「下載備份」存下的檔案。')}</small></span></li>
      </ul>
      {picked && 'error' in picked && <p className="note error-text" role="alert">{picked.error}</p>}
      {picked && 'backup' in picked && (
        <div className="ob-confirm" role="group" aria-labelledby="ob-restore-h">
          <h2 id="ob-restore-h" tabIndex={-1} ref={confirmHead}>{SYSTEM.restoreThis}</h2>
          {isZh ? <p>{backupSummaryZh(picked.summary, { days: false, dateOnly: true })}</p> : (
            <p>
              {picked.summary.exportedAt ? <>Saved {picked.summary.exportedAt.toLocaleDateString()}. </> : null}
              {picked.summary.cards.toLocaleString()} cards, {picked.summary.answers.toLocaleString()} answers
              {picked.summary.lessons > 0 ? <>, {picked.summary.lessons.toLocaleString()} lesson{picked.summary.lessons === 1 ? '' : 's'} completed</> : null}.
            </p>
          )}
          <div className="ob-btns">
            <button type="button" className="primary" disabled={busy} onClick={restore}>{busy ? tr('Restoring…', '還原中…') : tr('Restore this backup', '還原這個備份')}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => { setPicked(null); input.current?.click() }}>{tr('Choose another file', '選擇其他檔案')}</button>
          </div>
        </div>
      )}
      <div className="ob-grow" />
      {!ready && (
        <div className="ob-btns">
          {canSignIn && <button type="button" className="primary" onClick={onSignIn}>{SYSTEM.signInWithEmail}</button>}
          <button type="button" className={canSignIn ? 'secondary' : 'primary'} onClick={() => input.current?.click()}>{restoreFile}</button>
          <button type="button" className="ob-link" onClick={onFresh}>{tr('Never mind, start fresh', '算了，重新開始')}</button>
        </div>
      )}
      {pick}
    </>
  )
}
