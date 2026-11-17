// The Chinese interface checks shared by the suites that own the "system" screens (settings, tools, intro, update, move):
// boot with 繁體中文 and find English left in a screen's text and labels.

/** localStorage entry that starts the app in Traditional Chinese (Taiwan). */
export const ZH_SETTINGS = JSON.stringify({ uiLang: 'zh-TW' })

/**
 * English words (three or more Latin letters) left in the element's text and in its aria-label / title / placeholder / alt
 * attributes. Not counted: pinyin and English lesson content (lang="zh-Latn-pinyin" / lang="en"), `skip` elements (e.g. text
 * another screen owns, or names), and the `allow` strings ("TC Trainer", "XP", "QR Code", "App", the key name "Alt" and product names (iPhone, Android, Safari, Chrome), which Taiwan writes in
 * Latin letters, always). Closed <details> count too.
 */
export function leftoverEnglish(page, sel, { skip = [], allow = [] } = {}) {
  return page.evaluate((sel, skip, allow) => {
    const root = document.querySelector(sel)
    if (!root) return [`<no ${sel}>`]
    const clone = root.cloneNode(true)
    for (const s of ['[lang="zh-Latn-pinyin"]', '[lang="en"]', 'script', 'style', ...skip]) clone.querySelectorAll(s).forEach((e) => e.remove())
    const attrs = [...clone.querySelectorAll('[aria-label], [title], [placeholder], [alt]')]
      .flatMap((e) => ['aria-label', 'title', 'placeholder', 'alt'].map((a) => e.getAttribute(a) ?? ''))
    let t = [clone.textContent, ...attrs].join(' \n ')
    for (const a of ['TC Trainer', 'XP', 'QR Code', 'App', 'Alt', 'iPhone', 'Android', 'Safari', 'Chrome', 'TOCFL', 'CEFR', ...allow]) t = t.split(a).join(' ')
    return [...new Set(t.match(/[A-Za-z]{3,}/g) ?? [])]
  }, sel, skip, allow)
}
