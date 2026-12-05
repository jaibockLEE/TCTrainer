// Live speaking feedback pieces shared by the speaking screens (lesson speak-line, practice Speak / sentences, the
// "Say it in Chinese" round): characters that light up as they are heard, the hidden "Repeat after me" line, the moving
// level bars inside the microphone button, and the Perfect / not-quite verdict moment. Animations use transform and
// opacity only; prefers-reduced-motion turns them off (liveSpeech.css).
import { useMemo } from 'react'
import { blankFill, blankLayout, displayUnits, type BlankToken } from '../lib/speech/live'
import type { SpeechTier } from '../lib/speech/score'
import { SPEAK_MORE as S } from '../lib/l10n/lesson'
import './liveSpeech.css'

/** The display units of a line, numbered as the matcher numbers them. */
function useUnits(hanzi: string) {
  return useMemo(() => displayUnits(hanzi), [hanzi])
}

/**
 * The line's characters; the ones heard so far light up with a small pop. The count goes to screen readers through a
 * polite status (only while something is lit).
 */
export function LiveHanzi({ hanzi, lit, className = '' }: { hanzi: string; lit: ReadonlySet<number>; className?: string }) {
  const units = useUnits(hanzi)
  const scored = units.filter((u) => u.scored).length
  const heard = units.filter((u, i) => u.scored && lit.has(i)).length
  return (
    <>
      <span className={`st-hanzi ls-line ${className}`} lang="zh-TW" data-lit={heard}>
        {units.map((u, i) => <span key={i} className={lit.has(i) ? 'ls-ch ls-lit' : 'ls-ch'}>{u.ch}</span>)}
      </span>
      {heard > 0 && <span className="sp-sr" role="status">{S.heardSoFar(heard, scored)}</span>}
    </>
  )
}

/**
 * The hidden line of "Repeat after me": a blank per word (lib/speech/live.ts blankLayout), punctuation shown. A blank
 * shows each character once it is heard (the rest stay empty); `revealed` shows everything. Screen readers get a short
 * description instead of the blanks.
 */
export function HiddenLine({ hanzi, segs, lit, revealed, listening }: {
  hanzi: string
  segs?: readonly { h: string }[]
  lit: ReadonlySet<number>
  revealed: boolean
  listening: boolean
}) {
  const units = useUnits(hanzi)
  const tokens = useMemo(() => blankLayout(hanzi, segs), [hanzi, segs])
  const blanks = tokens.filter((t): t is Extract<BlankToken, { kind: 'blank' }> => t.kind === 'blank')
  const full = blanks.filter((b) => blankFill(b, lit) === 'full').length
  if (revealed) return <LiveHanzi hanzi={hanzi} lit={lit} className="ls-revealed" />
  return (
    <span className={`ls-hidden${listening ? ' ls-listening' : ''}`} data-blanks={blanks.length} data-full={full}>
      <span className="ls-blanks" aria-hidden="true" lang="zh-TW">
        {tokens.map((t, k) => t.kind === 'text'
          ? <span key={k} className="ls-punct">{t.text}</span>
          : (
            <span key={k} className={`ls-blank ls-${blankFill(t, lit)}`}>
              {t.chars.map((c) => (
                <span key={c} className={lit.has(c) ? 'ls-cell ls-lit' : 'ls-cell'}>
                  {/* An unheard character is never in the page: a same-width placeholder stands in. */}
                  {lit.has(c) ? units[c].ch : '　'.repeat(Math.max(1, Math.ceil([...units[c].ch].length / 2)))}
                </span>
              ))}
            </span>
          ))}
      </span>
      <span className="sp-sr" role="status">{S.hiddenLine(blanks.length, full)}</span>
    </span>
  )
}

/**
 * Level bars inside the microphone button that move with the real input level (0-1). Under reduced motion the bars are
 * hidden and a plain level bar (the old .mic-level, kept by the caller) shows the same level.
 */
export function MicWave({ level }: { level: number }) {
  const l = Math.max(0, Math.min(1, level))
  // Each bar reacts a little differently, so it reads as a voice and not a single meter.
  const shape = [0.45, 0.75, 1, 0.8, 0.55]
  return (
    <span className="ls-wave" aria-hidden="true">
      {shape.map((k, i) => <span key={i} style={{ transform: `scaleY(${(0.18 + 0.82 * Math.min(1, l * 1.6 * k)).toFixed(3)})` }} />)}
    </span>
  )
}

/** The verdict moment: a "Perfect!" badge with a small burst for a perfect answer; nothing for the others (the caller shakes gently for not quite). */
export function TierBadge({ tier }: { tier: SpeechTier | null }) {
  if (tier !== 'perfect') return null
  return (
    <p className="ls-perfect" data-tier="perfect">
      <span className="ls-burst" aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <i key={i} style={{ rotate: `${i * 45}deg` }} />)}</span>
      <span className="ls-perfect-text">{S.perfect}</span>
    </p>
  )
}
