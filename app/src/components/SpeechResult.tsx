import { useId, useMemo, useState } from 'react'
import { latinNoteText, type SpeechMatch, type SpeechVerdict } from '../lib/speechMatch'
import { PARTIAL_MIN, type SpeechScore, type SpeechTier } from '../lib/speech/score'
import { SCORE_TEXT } from '../lib/l10n/study'
import { L, tr } from '../lib/i18n'
import { LESSON_SPEAK } from '../lib/l10n/lesson'
import { TierBadge } from './LiveSpeech'
import { allGood, charMarks, type MarkResult } from '../lib/speech/marks'
import './SpeechResult.css'

const SHAPE = { good: '✓', close: '≈', bad: '✗' } as const
/** What a screen reader hears after each character (why it got its mark). */
const REASON = L({
  right: 'right', 'sound-alike': 'sounded like it', latin: 'sounded like it', 'tone-tip': 'tone a little off',
  'tone-close': 'tone a little off', 'tone-unclear': 'tone not measured', missed: 'not heard', 'tone-wrong': 'wrong tone',
} as const, {
  right: '正確', 'sound-alike': '聽起來很像', latin: '聽起來很像', 'tone-tip': '聲調差一點',
  'tone-close': '聲調差一點', 'tone-unclear': '聲調未能判斷', missed: '沒聽到', 'tone-wrong': '聲調不對',
})
/** The key: one entry per colour, each with its own shape (amber also covers a tone that could not be measured). */
const KEY = L({ good: 'right', close: 'close or unclear', bad: 'not heard or wrong tone' } as const, { good: '正確', close: '接近或不清楚', bad: '沒聽到或聲調不對' })

function Key() {
  return (
    <p className="sp-key" aria-hidden="true">
      {(['good', 'close', 'bad'] as const).map((m) => <span key={m} className={`sp-key-${m}`}><b>{SHAPE[m]}</b> {KEY[m]}</span>)}
    </p>
  )
}

/**
 * The target text with every character marked (lib/speech/marks.ts): green ✓ right, amber ≈ close (a sound-alike, a
 * tone tip, or a tone the pitch check could not measure), red ✗ not heard or a wrong tone. The shape and the underline differ too, never colour alone. `marks` (from
 * speechScoreFor) combine the word check with the tone calls; without them the word check alone decides. On the
 * speaking reviews it stands in for the question's characters (one display, not two). The key shows under it only when
 * something is not green (a line of ticks needs no key).
 */
export function SpokenChars({ match, marks, className = '' }: { match: SpeechMatch; marks?: readonly (MarkResult | null)[] | null; className?: string }) {
  const all = useMemo(() => (marks && marks.length === match.chars.length ? marks : charMarks(match, [])), [marks, match])
  return (
    <>
      <p className={`sp-line ${className}`} lang="zh-TW">
        {match.chars.map((c, i) => {
          const m = all[i]
          return c.status === null || !m
            ? <span key={i} className="sp-punct">{c.ch}</span>
            : (
              <span key={i} className={`sp-ch sp-${c.status} sp-m-${m.mark}`} data-mark={m.mark} data-reason={m.reason}>
                {c.ch}
                <span className="sp-mark" aria-hidden="true">{SHAPE[m.mark]}</span>
                <span className="sp-sr"> ({REASON[m.reason]})</span>
              </span>
            )
        })}
      </p>
      {!allGood(all) && <Key />}
    </>
  )
}

/** Han characters and digits only: what "Heard: …" is compared on (punctuation and spaces never make it differ). */
const core = (s: string) => [...s.normalize('NFKC')].filter((c) => /[\p{Script=Han}\d]/u.test(c)).join('')

/**
 * The result of a speaking attempt, compact (owner, 2026-12: one screen, no flavour text): the verdict on its own
 * centred row (the "Perfect!" badge, or "Score N · band"), and under it its parts ("Words N · Tones N") with a small
 * "?" that explains the check (and that the browser's online service does the recognition: also in Settings -> Speaking). "Heard: …" shows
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
      {/* Row 1, centred: the verdict alone (the Perfect! badge, or "Score N · band"). */}
      {(perfect || scored || verdict.kind !== 'unmeasured') && (
        <div className="sp-head">
          {perfect && <TierBadge tier={tier} />}
          {scored
            ? !perfect && <p className={`sp-message ${tone}`} aria-hidden="true">{SCORE_TEXT.headline(scored)}</p>
            : <p className={`sp-message ${tone}`} role="status">{verdict.message}</p>}
        </div>
      )}
      {/* Row 2: its parts ("Words N · Tones N") and the "?" about the check. */}
      {(scored || words) && <div className="sp-row">
        {scored && (
          // The visible text uses middle dots; the hidden sentence is what a screen reader hears (the score and both parts).
          <div className="sp-score" role="status">
            {SCORE_TEXT.parts(scored) && <p className="sp-parts" aria-hidden="true">{SCORE_TEXT.parts(scored)}</p>}
            <span className="sp-sr">{SCORE_TEXT.announcement(scored)}</span>
          </div>
        )}
        {words && (
          <button type="button" className="sp-info" aria-expanded={info} aria-controls={infoId} onClick={() => setInfo((x) => !x)}
            aria-label={tr('About the word check', '關於字詞檢查')}>
            <span aria-hidden="true">?</span>
          </button>
        )}
      </div>}
      {words && info && (
        <div className="sp-info-box" id={infoId}>
          <Key />
          <p className="note small">{tr('Speech recognition depends on your browser and can miss words. A clear, steady pace helps.', '語音辨識要看瀏覽器，可能會漏掉字。說得清楚、穩定會比較好。')}</p>
          <p className="note small sp-privacy">{LESSON_SPEAK.online}</p>
        </div>
      )}
    </div>
  )
}
