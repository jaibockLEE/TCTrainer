import { Fragment, type ReactNode } from 'react'
import { parsePinyin, syllableToZhuyin } from '../lib/pinyin'
import { useSettings } from '../lib/settings'

/** Pinyin and/or zhuyin for a word, coloured by tone if enabled. */
export function Reading({ pinyin, className = '' }: { pinyin: string; className?: string }) {
  const { reading, toneColors } = useSettings()
  const tokens = parsePinyin(pinyin)
  const colored = toneColors ? 'toned' : ''

  const pinyinLine = (
    <span className={`pinyin ${colored}`} lang="zh-Latn-pinyin">
      {tokens.map((t, i) =>
        t.kind === 'syllable'
          ? <span key={i} className={`tone-${t.tone}`}>{t.text}</span>
          : <Fragment key={i}>{t.text}</Fragment>,
      )}
    </span>
  )

  const zhuyinParts: ReactNode[] = []
  tokens.forEach((t, i) => {
    if (t.kind === 'syllable') {
      if (tokens[i - 1]?.kind === 'syllable' || tokens[i - 1]?.text === "'") zhuyinParts.push(' ')
      zhuyinParts.push(<span key={i} className={`tone-${t.tone}`}>{syllableToZhuyin(t.base, t.tone, t.erhua)}</span>)
    } else if (t.text !== "'") {
      zhuyinParts.push(<Fragment key={i}>{t.text}</Fragment>)
    }
  })
  const zhuyinLine = <span className={`zhuyin ${colored}`} lang="zh-Bopo">{zhuyinParts}</span>

  return (
    <span className={`reading ${className}`}>
      {reading !== 'zhuyin' && pinyinLine}
      {reading !== 'pinyin' && zhuyinLine}
    </span>
  )
}
