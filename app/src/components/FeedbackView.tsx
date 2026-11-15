import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { tr } from '../lib/i18n'
import { FEEDBACK_CATEGORIES, FEEDBACK_MAX_CHARS, FEEDBACK_MIN_CHARS, type FeedbackCategory } from '@shared'
import {
  currentAppVersion, currentLang, draftState, FEEDBACK_CATEGORY_LABELS, feedbackFailureCopy, sendFeedback, type FeedbackFailure,
} from '../lib/feedback'
import './help.css'
import './feedback.css'

type Phase = { kind: 'editing' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; failure: FeedbackFailure }

/**
 * "Send feedback", opened from the Study home header. Works signed in or out: the server attaches the account itself from
 * the session cookie. The message is plain text; the count is the cleaned length the server measures (shared/feedback.ts).
 * A hidden honeypot field (`website`) catches simple bots: people never see or fill it.
 */
export function FeedbackView({ onBack }: { onBack: () => void }) {
  const ids = useId()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const resultRef = useRef<HTMLParagraphElement>(null)
  const [category, setCategory] = useState<FeedbackCategory>('bug')
  const [message, setMessage] = useState('')
  const [website, setWebsite] = useState('')
  const [phase, setPhase] = useState<Phase>({ kind: 'editing' })
  const [tried, setTried] = useState(false)

  useEffect(() => { headingRef.current?.focus({ preventScroll: true }) }, [])

  const draft = draftState(message)
  const sending = phase.kind === 'sending'
  const showTooShort = tried && draft.tooShort
  const countId = `${ids}-count`
  const errId = `${ids}-err`
  const failure = phase.kind === 'failed' ? feedbackFailureCopy(phase.failure) : ''
  const fieldError = showTooShort ? tr(`Please write at least ${FEEDBACK_MIN_CHARS} characters.`, `請至少寫 ${FEEDBACK_MIN_CHARS} 個字。`) : draft.tooLong ? tr(`Please keep it to ${FEEDBACK_MAX_CHARS} characters.`, `請不要超過 ${FEEDBACK_MAX_CHARS} 個字。`) : ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (sending) return
    setTried(true)
    if (!draft.ready) return
    setPhase({ kind: 'sending' })
    const res = await sendFeedback({ category, message, appVersion: currentAppVersion(), lang: currentLang(), website })
    if (res.ok) {
      setPhase({ kind: 'sent' })
      setMessage('')
      setTried(false)
    } else {
      setPhase({ kind: 'failed', failure: res.kind })
    }
    requestAnimationFrame(() => resultRef.current?.focus({ preventScroll: true }))
  }

  return (
    <section className="help feedback panel" aria-labelledby={`${ids}-h`}>
      <div className="page-head">
        <button type="button" className="secondary help-back" onClick={onBack}>{tr("‹ Back", "‹ 返回")}</button>
        <h2 id={`${ids}-h`} tabIndex={-1} ref={headingRef}>{tr("Send feedback", "意見回饋")}</h2>
      </div>
      {phase.kind === 'sent' ? (
        <>
          <p className="feedback-result feedback-sent" role="status" tabIndex={-1} ref={resultRef}>{tr("Thank you! Your feedback was sent.", "謝謝你！你的意見已經送出。")}</p>
          <div className="buttons">
            <button type="button" className="primary feedback-btn" onClick={onBack}>{tr("Done", "完成")}</button>
            <button type="button" className="secondary feedback-btn" onClick={() => setPhase({ kind: 'editing' })}>{tr("Send more feedback", "再送一則意見")}</button>
          </div>
        </>
      ) : (
        <form className="feedback-form" onSubmit={submit} noValidate>
          <p>{tr("Tell us what is working, what is not, or what you would like. Please don't include personal details like your email or phone number.", "告訴我們什麼好用、什麼不好用，或你希望有什麼功能。請不要寫個人資料，例如 Email 或電話號碼。")}</p>
          <label className="feedback-field">
            <span>{tr("What is it about?", "關於什麼？")}</span>
            <select value={category} onChange={(e) => setCategory(e.target.value as FeedbackCategory)} disabled={sending}>
              {FEEDBACK_CATEGORIES.map((c) => <option key={c} value={c}>{FEEDBACK_CATEGORY_LABELS[c]}</option>)}
            </select>
          </label>
          <label className="feedback-field">
            <span>{tr("Your feedback", "你的意見")}</span>
            <textarea
              value={message}
              maxLength={FEEDBACK_MAX_CHARS}
              rows={6}
              required
              minLength={FEEDBACK_MIN_CHARS}
              disabled={sending}
              aria-invalid={fieldError ? true : undefined}
              aria-describedby={fieldError ? `${countId} ${errId}` : countId}
              onChange={(e) => { setMessage(e.target.value); if (phase.kind === 'failed') setPhase({ kind: 'editing' }) }}
            />
            <span id={countId} className="note feedback-count">{tr(`${draft.length} of ${FEEDBACK_MAX_CHARS} characters`, `${draft.length} / ${FEEDBACK_MAX_CHARS} 字`)}{draft.tooShort ? tr(` (at least ${FEEDBACK_MIN_CHARS})`, `（至少 ${FEEDBACK_MIN_CHARS} 字）`) : ''}</span>
          </label>
          {fieldError && <p id={errId} className="feedback-error">{fieldError}</p>}
          {/* Honeypot for bots: hidden from people and from assistive technology. */}
          <div className="feedback-hp" aria-hidden="true">
            <label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
          </div>
          {failure && <p className="feedback-result feedback-error" role="alert" tabIndex={-1} ref={resultRef}>{failure}</p>}
          <p className="sr-only" role="status">{sending ? tr('Sending your feedback...', '正在送出你的意見...') : ''}</p>
          <div className="buttons">
            <button type="submit" className="primary feedback-btn" disabled={sending}>{sending ? tr('Sending...', '送出中...') : tr('Send', '送出')}</button>
            <button type="button" className="secondary feedback-btn" onClick={onBack} disabled={sending}>{tr("Back", "返回")}</button>
          </div>
        </form>
      )}
    </section>
  )
}
