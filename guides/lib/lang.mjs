// Guide languages. English is the source; a storyboard carries its Mandarin (Taiwan) text next to the English:
//   top level:  zh: { title, summary }
//   each step:  zh: { caption, detail?, say? }     (detail is dropped when the English one has no Chinese)
//   a tap/highlight by visible text:  { text: 'Start', zh: '開始', ... }  (the Chinese guides record the app in Chinese)
// `npm run guides -- --lang=zh-TW` records with the app set to 繁體中文 (settings.uiLang) and writes app/public/help/zh-TW/ and
// app/public/help/guides.zh-TW.json. Chinese copy is AI-written and has not been proofread by the owner.
import { resolve } from 'node:path'
import { OUT, WORK } from './env.mjs'

export const LANGS = ['en', 'zh-TW']

/** Where a language's media, PDFs and screenshots go, its manifest file and its public path prefix. */
export function outFor(lang) {
  const en = lang === 'en'
  const out = en ? OUT : resolve(OUT, lang)
  return {
    lang,
    out,
    pdf: resolve(out, 'pdf'),
    shots: en ? resolve(WORK, 'shots') : resolve(WORK, 'shots', lang),
    frames: en ? resolve(WORK, 'frames') : resolve(WORK, 'frames', lang),
    manifest: resolve(OUT, en ? 'guides.json' : `guides.${lang}.json`),
    /** Public path of a file in this language's folder: /help/<file> or /help/zh-TW/<file>. */
    path: (file) => (en ? `/help/${file}` : `/help/${lang}/${file}`),
  }
}

/** Words the generator itself puts into videos, PDFs and the manifest. */
export const TEXT = {
  en: {
    htmlLang: 'en',
    stepOf: (i, n) => `STEP ${i} OF ${n}`,
    illustration: 'ILLUSTRATION',
    audience: { learner: 'For learners', teacher: 'For teachers and group admins', both: 'For learners and teachers' },
    booklets: {
      'learner-guide': { title: 'Learner guide', summary: 'All the learner guides in one printable booklet.' },
      'teacher-guide': { title: 'Teacher guide', summary: 'Everything a teacher or group admin needs, in one printable booklet.' },
    },
    pdf: {
      userGuide: 'TC Trainer user guide',
      inBooklet: 'In this booklet',
      website: 'Website:',
      step: (i) => `Step ${i}. `,
      shotAlt: (i, caption) => `Screenshot for step ${i}: ${caption}`,
      mockNote: 'These pictures are drawings that show roughly what you will see. Your phone may look a little different. Read the words next to each picture.',
      videoNote: 'Watch the short video with a voice and big captions in the app: Settings, then Help and about, then Help and guides. These pages show the same steps.',
      page: (n, of) => `page ${n} of ${of}`,
    },
  },
  'zh-TW': {
    htmlLang: 'zh-Hant-TW',
    stepOf: (i, n) => `第 ${i} 步，共 ${n} 步`,
    illustration: '示意圖',
    audience: { learner: '給學習者', teacher: '給老師和群組管理員', both: '給學習者和老師' },
    booklets: {
      'learner-guide': { title: '學習者手冊', summary: '所有學習者教學，合成一本可以列印的手冊。' },
      'teacher-guide': { title: '老師手冊', summary: '老師或群組管理員需要的一切，合成一本可以列印的手冊。' },
    },
    pdf: {
      userGuide: 'TC Trainer 使用教學',
      inBooklet: '這本手冊的內容',
      website: '網站：',
      step: (i) => `第 ${i} 步。`,
      shotAlt: (i, caption) => `第 ${i} 步的截圖：${caption}`,
      mockNote: '這些圖片是畫的，大概呈現你會看到的畫面。你的手機看起來可能有點不一樣，請看每張圖旁邊的文字。',
      videoNote: '在 App 裡可以看有語音和大字幕的短影片：設定 → 說明與關於 → 說明與教學。這幾頁有一樣的步驟。',
      page: (n, of) => `第 ${n} 頁，共 ${of} 頁`,
    },
  },
}

const locTarget = (t, lang) => (t && typeof t === 'object' && !Array.isArray(t) && 'text' in t ? { ...t, text: t[lang === 'zh-TW' ? 'zh' : 'en'] ?? t.text } : t)

/**
 * The storyboard in `lang`: title, summary, captions and details from its `zh` fields, taps by visible text switched to the
 * Chinese label, and the app recorded in Chinese. Throws when a Chinese text is missing, so no guide is half translated.
 */
export function localize(sb, lang) {
  if (lang === 'en') return sb
  const where = (what) => `storyboard ${sb.id}: no Chinese ${what} (add a zh field)`
  if (!sb.zh?.title || !sb.zh?.summary) throw new Error(where('title/summary'))
  return {
    ...sb,
    title: sb.zh.title,
    summary: sb.zh.summary,
    audienceLabel: TEXT[lang].audience[sb.audience],
    settings: { ...(sb.settings ?? {}), uiLang: lang },
    steps: sb.steps.map((st, i) => {
      if (!st.zh?.caption) throw new Error(where(`caption for step ${i + 1}`))
      return {
        ...st,
        caption: st.zh.caption,
        detail: st.zh.detail,
        say: st.zh.say,
        tap: Array.isArray(st.tap) ? st.tap.map((t) => locTarget(t, lang)) : locTarget(st.tap, lang),
        highlight: Array.isArray(st.highlight) ? st.highlight.map((t) => locTarget(t, lang)) : locTarget(st.highlight, lang),
      }
    }),
  }
}
