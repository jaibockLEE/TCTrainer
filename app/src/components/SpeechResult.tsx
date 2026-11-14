import type { SpeechMatch, SpeechVerdict } from '../lib/speechMatch'
import { PARTIAL_MIN, scoreAnnouncement, scoreCoach, scoreHeadline, scoreParts, type SpeechScore } from '../lib/speech/score'
import './SpeechResult.css'

const MARK = { heard: '✓', 'sound-alike': '≈', missed: '✗' } as const
const LABEL = { heard: 'heard', 'sound-alike': 'sounded like it', missed: 'not heard' } as const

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
          <p className="sp-key" aria-hidden="true"><span>✓ heard</span><span>≈ sounded like it</span><span>✗ not heard</span></p>
          <p className="sp-heard-text">
            {/[\p{Script=Han}\d]/u.test(words.recognized) ? <>Heard: <span lang="zh-TW">{words.recognized}</span></> : 'No Chinese words were recognised.'}
          </p>
        </>
      )}
      {scored ? (
        // The visible text uses middle dots; the hidden sentence is what a screen reader hears (the score and both parts).
        <div className="sp-score" role="status">
          <p className={`sp-message ${tone}`} aria-hidden="true">{scoreHeadline(scored)}</p>
          {scoreParts(scored) && <p className="sp-parts" aria-hidden="true">{scoreParts(scored)}</p>}
          <span className="sp-sr">{scoreAnnouncement(scored)}</span>
          <p className="sp-coach">{scoreCoach(scored)}</p>
        </div>
      ) : verdict.kind !== 'unmeasured' && <p className={`sp-message ${tone}`} role="status">{verdict.message}</p>}
      {words && words.missed > 0 && (
        <p className="note small">Speech recognition depends on your browser and can miss words. A clear, steady pace helps.</p>
      )}
    </div>
  )
}
