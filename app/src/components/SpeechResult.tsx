import { useId, useState } from 'react'
import { allHeard, latinNoteText, type SpeechMatch, type SpeechVerdict } from '../lib/speechMatch'
import { PARTIAL_MIN, type SpeechScore, type SpeechTier } from '../lib/speech/score'
import { SCORE_TEXT } from '../lib/l10n/study'
import { L, tr } from '../lib/i18n'
import { LESSON_SPEAK } from '../lib/l10n/lesson'
import { TierBadge } from './LiveSpeech'
import './SpeechResult.css'

const MARK = { heard: '✓', 'sound-alike': '≈', missed: '✗' } as const
const LABEL = L({ heard: 'heard', 'sound-alike': 'sounded like it', missed: 'not heard' } as const, { heard: '聽到了', 'sound-alike': '聽起來很像', missed: '沒聽到' })

/**
 * The target text with every character marked by what speech recognition made of it (not by colour alone). On the
 * speaking reviews it stands in for the question's characters (one display, not two). The ✓ ≈ ✗ key shows under it only
 * when something was not fully heard (a line of ticks needs no key).
 */
export function SpokenChars({ match, className = '' }: { match: SpeechMatch; className?: string }) {
  return (
    <>
      <p className={`sp-line ${className}`} lang="zh-TW">
        {match.chars.map((c, i) => c.status === null
          ? <span key={i} className="sp-punct">{c.ch}</span>
          : (
            <span key={i} className={`sp-ch sp-${c.status}`}>
              {c.ch}
              <span className="sp-mark" aria-hidden="true">{MARK[c.status]}</span>
              <span className="sp-sr"> ({LABEL[c.status]})</span>
            </span>
          ))}
      </p>
      {!allHeard(match) && (
        <p className="sp-key" aria-hidden="true"><span>✓ {LABEL.heard}</span><span>≈ {LABEL['sound-alike']}</span><span>✗ {LABEL.missed}</span></p>
      )}
    </>
  )
}

/** Han characters and digits only: what "Heard: …" is compared on (punctuation and spaces never make it differ). */
const core = (s: string) => [...s.normalize('NFKC')].filter((c) => /[\p{Script=Han}\d]/u.test(c)).join('')

/**
 * The result of a speaking attempt, compact (owner, 2026-12: one screen, no flavour text): one row with the verdict
 * (the "Perfect!" badge, or "Score N · band") and its parts ("Words N · Tones N"), plus a small "?" that explains the
 * check (and that the browser's online service does the recognition: also in Settings -> Speaking). "Heard: …" shows
 * only when it differs from the target. The marked characters themselves are SpokenChars, shown by the caller in place
 * of the question's characters. `recognition`: the words were checked by speech recognition (the privacy note applies).
 */
export function SpeechResult({ words, verdict, score, tier = null, target }: {
  words: SpeechMatch | null
  verdict: SpeechVerdict
  score?: SpeechScore | null
  tier?: SpeechTier | null
  /** The text that was asked for: "Heard: …" is hidden when the recogniser heard exactly that. */
  target?: string
}) {
  const scored = score && score.used !== 'none' ? score : null
  const tone = scored
    ? scored.passed ? 'pass' : scored.score >= PARTIAL_MIN ? 'warn' : 'fail'
    : verdict.pass === true ? 'pass' : verdict.kind === 'right-words-tones' || verdict.kind === 'tones-ok-words-missed' ? 'warn' : 'fail'
  const [info, setInfo] = useState(false)
  const infoId = useId()
  const hasHan = words ? /[\p{Script=Han}\d]/u.test(words.recognized) || !!words.latin?.length : false
  const heardDiffers = !!words && (!hasHan || target === undefined || core(words.recognized) !== core(target) || !!words.latin?.length)
  const perfect = tier === 'perfect'
  return (
    <div className="sp-result">
      {words && heardDiffers && (
        <p className="sp-heard-text">
          {hasHan
            ? <>{tr('Heard:', '聽到：')} <span lang="zh-TW">{words.recognized}</span>{words.latin?.length ? <span className="sp-latin"> ({latinNoteText(words)})</span> : null}</>
            : tr('No Chinese words were recognised.', '沒有認出任何中文字。')}
        </p>
      )}
      <div className="sp-row">
        {perfect && <TierBadge tier={tier} />}
        {scored ? (
          // The visible text uses middle dots; the hidden sentence is what a screen reader hears (the score and both parts).
          <div className="sp-score" role="status">
            {!perfect && <p className={`sp-message ${tone}`} aria-hidden="true">{SCORE_TEXT.headline(scored)}</p>}
            {SCORE_TEXT.parts(scored) && <p className="sp-parts" aria-hidden="true">{SCORE_TEXT.parts(scored)}</p>}
            <span className="sp-sr">{SCORE_TEXT.announcement(scored)}</span>
          </div>
        ) : verdict.kind !== 'unmeasured' && <p className={`sp-message ${tone}`} role="status">{verdict.message}</p>}
        {words && (
          <button type="button" className="sp-info" aria-expanded={info} aria-controls={infoId} onClick={() => setInfo((x) => !x)}
            aria-label={tr('About the word check', '關於字詞檢查')}>
            <span aria-hidden="true">?</span>
          </button>
        )}
      </div>
      {words && info && (
        <div className="sp-info-box" id={infoId}>
          <p className="sp-key"><span>✓ {LABEL.heard}</span><span>≈ {LABEL['sound-alike']}</span><span>✗ {LABEL.missed}</span></p>
          <p className="note small">{tr('Speech recognition depends on your browser and can miss words. A clear, steady pace helps.', '語音辨識要看瀏覽器，可能會漏掉字。說得清楚、穩定會比較好。')}</p>
          <p className="note small sp-privacy">{LESSON_SPEAK.online}</p>
        </div>
      )}
    </div>
  )
}
