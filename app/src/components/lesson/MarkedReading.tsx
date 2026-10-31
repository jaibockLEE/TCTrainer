// Pinyin / zhuyin line of a grammar example with the grammar term's syllables set in <strong>.
// Same markup as components/Reading.tsx (so the tone colours and the user's reading setting apply), plus the marks.
import { Fragment, type ReactNode } from 'react'
import { Reading } from '../Reading'
import { parsePinyin, syllableToZhuyin, type PinyinToken } from '../../lib/pinyin'
import { useSettings } from '../../lib/settings'

/** Per token: is it part of a marked run? Whitespace between two marked syllables belongs to the run. */
function markTokens(tokens: PinyinToken[], marked: ReadonlySet<number>): boolean[] {
  const ord: number[] = []
  let n = 0
  for (const t of tokens) ord.push(t.kind === 'syllable' ? n++ : -1)
  return tokens.map((t, i) => {
    if (t.kind === 'syllable') return marked.has(ord[i])
    if (!/^\s+$/.test(t.text)) return false
    const prev = tokens[i - 1]
    const next = tokens[i + 1]
    return !!prev && !!next && prev.kind === 'syllable' && next.kind === 'syllable' && marked.has(ord[i - 1]) && marked.has(ord[i + 1])
  })
}

/** Consecutive nodes with the same mark share one <strong>. */
function runs(nodes: ReactNode[], strong: boolean[]): ReactNode[] {
  const out: ReactNode[] = []
  for (let i = 0; i < nodes.length;) {
    let j = i
    while (j < nodes.length && strong[j] === strong[i]) j++
    const part = nodes.slice(i, j)
    out.push(strong[i] ? <strong key={i} className="gl-term">{part}</strong> : <Fragment key={i}>{part}</Fragment>)
    i = j
  }
  return out
}

/** `marked` holds syllable ordinals (see highlightExample); null or empty renders the plain reading. */
export function MarkedReading({ pinyin, marked }: { pinyin: string; marked: readonly number[] | null }) {
  const { reading, toneColors } = useSettings()
  if (!marked || !marked.length) return <Reading pinyin={pinyin} />
  const set = new Set(marked)
  const tokens = parsePinyin(pinyin)
  const strong = markTokens(tokens, set)
  const colored = toneColors ? 'toned' : ''

  const pinyinNodes = tokens.map((t, i) =>
    t.kind === 'syllable' ? <span key={i} className={`tone-${t.tone}`}>{t.text}</span> : <Fragment key={i}>{t.text}</Fragment>)

  // zhuyin: the same tokens, a space between syllables, apostrophes dropped (as Reading does)
  const zyNodes: ReactNode[] = []
  const zyStrong: boolean[] = []
  tokens.forEach((t, i) => {
    if (t.kind === 'syllable') {
      if (tokens[i - 1]?.kind === 'syllable' || tokens[i - 1]?.text === "'") {
        zyNodes.push(' ')
        zyStrong.push(strong[i] && !!strong[i - 1])
      }
      zyNodes.push(<span key={i} className={`tone-${t.tone}`}>{syllableToZhuyin(t.base, t.tone, t.erhua)}</span>)
      zyStrong.push(strong[i])
    } else if (t.text !== "'") {
      zyNodes.push(<Fragment key={i}>{t.text}</Fragment>)
      zyStrong.push(strong[i])
    }
  })

  return (
    <span className="reading">
      {reading !== 'zhuyin' && <span className={`pinyin ${colored}`} lang="zh-Latn-pinyin">{runs(pinyinNodes, strong)}</span>}
      {reading !== 'pinyin' && <span className={`zhuyin ${colored}`} lang="zh-Bopo">{runs(zyNodes, zyStrong)}</span>}
    </span>
  )
}
