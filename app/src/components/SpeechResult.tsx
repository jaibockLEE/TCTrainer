import { latinNoteText, type SpeechMatch, type SpeechVerdict } from '../lib/speechMatch'
import { PARTIAL_MIN, type SpeechScore } from '../lib/speech/score'
import { SCORE_TEXT } from '../lib/l10n/study'
import { L, tr } from '../lib/i18n'
import './SpeechResult.css'

const MARK = { heard: '✓', 'sound-alike': '≈', missed: '✗' } as const
const LABEL = L({ heard: 'heard', 'sound-alike': 'sounded like it', missed: 'not heard' } as const, { heard: '聽到了', 'sound-alike': '聽起來很像', missed: '沒聽到' })

/** The target text with every character marked by what speech recognition made of it (not by colour alone). */
export function SpokenChars({ match }: { match: SpeechMatch }) {
  return (
    <p className="sp-line" lang="zh-TW">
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
  )
}

/**
 * What was heard and how it compares, then the combined verdict. `words` is the character
 * result (null when the words could not be checked); `verdict` combines it with the tones.
 */
export function SpeechResult({ words, verdict, score }: { words: SpeechMatch | null; verdict: SpeechVerdict; score?: SpeechScore | null }) {
  const scored = score && score.used !== 'none' ? score : null
  const tone = scored
    ? scored.passed ? 'pass' : scored.score >= PARTIAL_MIN ? 'warn' : 'fail'
    : verdict.pass === true ? 'pass' : verdict.kind === 'right-words-tones' || verdict.kind === 'tones-ok-words-missed' ? 'warn' : 'fail'
  return (
    <div className="sp-result">
      {words && (
        <>
          <SpokenChars match={words} />
          <p className="sp-key" aria-hidden="true"><span>✓ {LABEL.heard}</span><span>≈ {LABEL['sound-alike']}</span><span>✗ {LABEL.missed}</span></p>
          <p className="sp-heard-text">
            {/[\p{Script=Han}\d]/u.test(words.recognized) || words.latin?.length
              ? <>{tr('Heard:', '聽到：')} <span lang="zh-TW">{words.recognized}</span>{words.latin?.length ? <span className="sp-latin"> ({latinNoteText(words)})</span> : null}</>
              : tr('No Chinese words were recognised.', '沒有認出任何中文字。')}
          </p>
        </>
      )}
      {scored ? (
        // The visible text uses middle dots; the hidden sentence is what a screen reader hears (the score and both parts).
        <div className="sp-score" role="status">
          <p className={`sp-message ${tone}`} aria-hidden="true">{SCORE_TEXT.headline(scored)}</p>
          {SCORE_TEXT.parts(scored) && <p className="sp-parts" aria-hidden="true">{SCORE_TEXT.parts(scored)}</p>}
          <span className="sp-sr">{SCORE_TEXT.announcement(scored)}</span>
          <p className="sp-coach">{SCORE_TEXT.coach(scored)}</p>
        </div>
      ) : verdict.kind !== 'unmeasured' && <p className={`sp-message ${tone}`} role="status">{verdict.message}</p>}
      {words && words.missed > 0 && (
        <p className="note small">{tr('Speech recognition depends on your browser and can miss words. A clear, steady pace helps.', '語音辨識要看瀏覽器，可能會漏掉字。說得清楚、穩定會比較好。')}</p>
      )}
    </div>
  )
}
