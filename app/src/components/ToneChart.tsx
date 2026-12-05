import type { ToneAnalysis } from '../lib/tones/analyze'
import type { ExpectedSyllable } from '../lib/tones/classify'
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
}

/**
 * The learner's pitch (solid) over the model voice's (dashed), one column per
 * syllable, on a semitone scale centered on each speaker's own mid pitch.
 */
export function ToneChart({ expected, learner, model, hints }: Props) {
  const n = expected.length
  const width = n * COL
  return (
    <figure className="tone-chart">
      <svg viewBox={`0 0 ${width} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label={tr('Your pitch compared with the model voice', '你的音高和示範聲音的比較')}>
        <rect className="band-high" x={0} y={0} width={width} height={y(2)} />
        <rect className="band-low" x={0} y={y(-2)} width={width} height={HEIGHT - y(-2)} />
        {Array.from({ length: n - 1 }, (_, i) => (
          <line key={i} className="divider" x1={(i + 1) * COL} x2={(i + 1) * COL} y1={0} y2={HEIGHT} />
        ))}
        {model?.contours.map((pts, i) => <path key={`m${i}`} className="contour model" d={path(pts, i)} />)}
        {learner?.contours.map((pts, i) => <path key={`l${i}`} className="contour learner" d={path(pts, i)} />)}
      </svg>
      <div className="tone-verdicts" style={{ gridTemplateColumns: `repeat(${n}, 1fr)` }}>
        {expected.map((e, i) => {
          const s = learner?.syllables[i]
          return (
            <div key={i} className="tone-verdict">
              <span className={`tone-${e.tone} syl`}>{e.text}</span>
              {e.written && <small className="sandhi" title={tr('Said with tone 2 before another tone 3', '在另一個第三聲前面念成第二聲')}>{tr('said as tone 2', '念成第二聲')}</small>}
              {!learner ? null
                : s?.correct === false && hints?.[i] ? <span className="tip">{tr('tip:', '提示：')} {SPEAK_MORE.toneHint(e.tone)}</span>
                : s?.correct === true ? <span className="ok">✓ {TONE_NAMES[e.tone]}</span>
                  : s?.correct === false ? <span className="bad">✗ {tr(`sounded ${TONE_NAMES[s.heard!]}`, `聽起來像${TONE_NAMES[s.heard!]}`)}</span>
                    : <span className="skip">{e.tone === 5 ? tr('not checked', '不檢查') : tr('unclear', '不清楚')}</span>}
            </div>
          )
        })}
      </div>
      <figcaption>
        <span className="key learner" /> {tr('You', '你')} <span className="key model" /> {tr('Model', '示範')}
      </figcaption>
    </figure>
  )
}
