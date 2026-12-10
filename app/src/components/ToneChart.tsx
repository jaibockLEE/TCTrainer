import type { ToneAnalysis } from '../lib/tones/analyze'
import type { ExpectedSyllable } from '../lib/tones/classify'
import type { ToneVerdict } from '../lib/speech/score'
import { tr } from '../lib/i18n'
import { SPEAK_MORE } from '../lib/l10n/lesson'
import './liveSpeech.css'

const TONE_NAMES: Record<number, string> = tr(
  { 1: 'high', 2: 'rising', 3: 'low', 4: 'falling', 5: 'neutral' },
  { 1: '第一聲', 2: '第二聲', 3: '第三聲', 4: '第四聲', 5: '輕聲' },
)

const COL = 100
const TOP = 7
const BOTTOM = -8
const HEIGHT = 110
const y = (st: number) => ((TOP - Math.max(BOTTOM, Math.min(TOP, st))) / (TOP - BOTTOM)) * HEIGHT

/** More syllables than this: each verdict is a mark under its syllable, and the misses and tips are spelled out once below. */
const WIDE = 4
/** More syllables than this: the columns are too narrow for the syllables, so only their marks show (the pinyin is above). */
const DENSE = 10

/** SVG path through a syllable's pitch points, broken where the voice drops out. */
function path(points: { x: number; y: number }[], column: number): string {
  // Points are evenly spaced frames; a jump of several steps means unvoiced frames in between.
  const step = Math.min(...points.slice(1).map((p, i) => p.x - points[i].x), 1)
  let d = ''
  let prev: number | null = null
  for (const p of points) {
    const px = column * COL + 8 + p.x * (COL - 16)
    d += `${prev === null || p.x - prev > step * 3.5 ? 'M' : 'L'}${px.toFixed(1)},${y(p.y).toFixed(1)}`
    prev = p.x
  }
  return d
}

interface Props {
  expected: ExpectedSyllable[]
  learner: ToneAnalysis | null
  model: ToneAnalysis | null
  /**
   * Per syllable: the pitch check disagreed but the recogniser heard the character itself, so the tone counts
   * (lib/speech/adapt.ts toneCalls). Shown as a neutral tip, never a cross.
   */
  hints?: readonly boolean[]
  /**
   * Per syllable, the tone call the score used (lib/speech/adapt.ts toneCalls verdict). When given it decides the chip,
   * so a call the model voice settled ("right") is never shown as a cross, and a near miss is amber, not red.
   */
  verdicts?: readonly ToneVerdict[]
}

/** ok = green ✓, tip / close = amber ~ / ≈, bad = red ✗, skip = grey · (the same colours as the characters' marks). */
type Kind = 'ok' | 'bad' | 'close' | 'tip' | 'skip'

/**
 * The learner's pitch (solid) over the model voice's (dashed), one column per syllable, on a semitone scale centered on
 * each speaker's own mid pitch. Compact (owner, 2026-12: one screen): a short chart and the verdicts as chips under their
 * syllables. A word: "✓ high" / "✗ sounded rising" / "tip: …"; a sentence (more than WIDE syllables): a mark per syllable
 * (the full verdict for screen readers and as a tooltip) and the misses and tips spelled out in one line under it. The
 * You / Model key shows only when the model's line is drawn.
 */
export function ToneChart({ expected, learner, model, hints, verdicts: calls }: Props) {
  const n = expected.length
  const width = n * COL
  const wide = n > WIDE
  const dense = n > DENSE
  const sounded = (heard: number | null | undefined) => heard ? tr(`sounded ${TONE_NAMES[heard]}`, `聽起來像${TONE_NAMES[heard]}`) : tr('a little off', '差一點')
  const verdicts = expected.map((e, i): { kind: Kind; mark: string; text: string } | null => {
    const s = learner?.syllables[i]
    if (!learner) return null
    const call = calls?.[i]
    if (s?.correct === false && hints?.[i]) return { kind: 'tip', mark: '~', text: `${tr('tip:', '提示：')} ${SPEAK_MORE.toneHint(e.tone)}` }
    if (s?.correct === true || (call === 'right' && s?.correct === false)) return { kind: 'ok', mark: '✓', text: `✓ ${TONE_NAMES[e.tone]}` }
    if (s?.correct === false && call === 'close') return { kind: 'close', mark: '≈', text: `≈ ${sounded(s.heard)}` }
    if (s?.correct === false) return { kind: 'bad', mark: '✗', text: `✗ ${sounded(s.heard)}` }
    return { kind: 'skip', mark: '·', text: e.tone === 5 ? tr('not checked', '不檢查') : tr('unclear', '不清楚') }
  })
  // At most two, the misses before the near misses and tips: one short line, never a list (the chips above carry every syllable).
  const notes = wide ? (['bad', 'close', 'tip'] as const).flatMap((kind) => expected.flatMap((e, i) => {
    const v = verdicts[i]
    return v && v.kind === kind ? [{ e, v }] : []
  })).slice(0, 2) : []
  return (
    <figure className={`tone-chart${wide ? ' tone-wide' : ''}${dense ? ' tone-dense' : ''}`}>
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={tr('Your pitch compared with the model voice', '你的音高和示範聲音的比較')}>
        <rect className="band-high" x={0} y={0} width={width} height={y(2)} />
        <rect className="band-low" x={0} y={y(-2)} width={width} height={HEIGHT - y(-2)} />
        {Array.from({ length: n - 1 }, (_, i) => (
          <line key={i} className="divider" x1={(i + 1) * COL} x2={(i + 1) * COL} y1={0} y2={HEIGHT} />
        ))}
        {model?.contours.map((pts, i) => <path key={`m${i}`} className="contour model" d={path(pts, i)} />)}
        {learner?.contours.map((pts, i) => <path key={`l${i}`} className="contour learner" d={path(pts, i)} />)}
      </svg>
      <div className="tone-verdicts" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
        {expected.map((e, i) => {
          const v = verdicts[i]
          return (
            <div key={i} className="tone-verdict">
              <span className={`tone-${e.tone} syl`} aria-hidden={dense || undefined}>{e.text}</span>
              {e.written && !wide && <small className="sandhi" title={tr('Said with tone 2 before another tone 3', '在另一個第三聲前面念成第二聲')}>{tr('said as tone 2', '念成第二聲')}</small>}
              {v && (wide
                ? <span className={`chip ${v.kind}`} title={v.text}><span aria-hidden="true">{v.mark}</span><span className="sr-only">{dense ? `${e.text}: ${v.text}` : v.text}</span></span>
                : <span className={`chip ${v.kind}`}>{v.text}</span>)}
            </div>
          )
        })}
      </div>
      {notes.length > 0 && (
        // Already said per syllable to screen readers (the chips above).
        <p className="tone-notes" aria-hidden="true">
          {notes.map(({ e, v }, k) => (
            <span key={k}><b className={`tone-${e.tone}`}>{e.text}</b> {v.kind === 'tip' ? v.text : v.text.replace(/^[✗≈] /, '')}</span>
          ))}
        </p>
      )}
      {model && (
        <figcaption>
          <span className="key learner" /> {tr('You', '你')} <span className="key model" /> {tr('Model', '示範')}
        </figcaption>
      )}
    </figure>
  )
}
