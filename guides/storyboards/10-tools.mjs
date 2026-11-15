// The Tools tab: Dictionary, Camera and Handwriting. Everything runs on the device; the English translation switch (which needs
// the server's /api/translate) is left out on purpose. The photo is the e2e textbook fixture.
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const PHOTO = resolve(ROOT, 'e2e/fixtures/ocr/textbook.jpg')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Writes `ch` in the Handwriting square like a finger (real pointer events, with the guide's dot), along its stroke centre lines. */
async function writeChar(h, ch) {
  const medians = JSON.parse(readFileSync(resolve(ROOT, 'app/public/hanzi', `${ch}.json`), 'utf8')).medians
  const { page } = h
  const r = await page.$eval('.hw-pad', (c) => { const b = c.getBoundingClientRect(); return { x: b.left, y: b.top, s: b.width } })
  const at = ([x, y]) => ({ x: r.x + 8 + (x / 1024) * (r.s - 16), y: r.y + 8 + ((900 - y) / 1024) * (r.s - 16) })
  for (const stroke of medians) {
    const pts = stroke.map(at)
    await page.evaluate((x, y) => window.__g.point(x, y), pts[0].x, pts[0].y)
    await h.hold(200)
    await page.mouse.move(pts[0].x, pts[0].y)
    await page.mouse.down()
    for (const p of pts.slice(1)) {
      await page.mouse.move(p.x, p.y, { steps: 3 })
      await page.evaluate((x, y) => window.__g.point(x, y), p.x, p.y)
      await sleep(h.video ? 30 : 0)
    }
    await page.mouse.up()
    await page.evaluate(() => window.__g.tapped(-100, -100))
    await sleep(h.video ? 200 : 40)
  }
}

/** Back to the Tools list (unrecorded, no dot). */
const toTools = (h) => h.page.$eval('.tools-back', (b) => b.click()).then(() => h.waitFor('[data-tool="camera"]'))

export default {
  id: 'tools',
  title: 'Tools: dictionary, camera and handwriting',
  audience: 'learner',
  for: 'everyone',   // who the app shows it to: 'everyone' | 'teachers' (admin/super accounts; UI-level only, the files are public)
  summary: 'Look up any word from the books, read Chinese from a photo, and write a character with your finger to find it.',
  zh: {
    title: '工具：字典、相機和手寫',
    summary: '查課本裡的任何單字、從照片讀出中文，或用手指寫字來找到它。',
  },
  fake: { signedIn: false },
  steps: [
    {
      caption: 'Tap Tools at the bottom.',
      detail: 'Tools has three helpers: Dictionary, Camera and Handwriting.',
      zh: { caption: '點下面的「工具」。', detail: '「工具」裡有三個小幫手：字典、相機和手寫。' },
      shot: 'tab', tap: { text: 'Tools', sel: 'nav.tabs button', exact: true, zh: '工具' },
    },
    {
      caption: 'Tap Dictionary. It has every word from the books.',
      zh: { caption: '點「字典」。課本裡的每個單字都在這裡。' },
      shot: 'dictionary', tap: '[data-tool="dictionary"]',
    },
    {
      caption: 'Search by characters, pinyin or English. Here we type teacher.',
      detail: 'The closest matches come first. Tap the play button next to a word to hear it. Filters lets you choose books and lessons.',
      zh: { caption: '可以用漢字、拼音或英文搜尋。這裡輸入 teacher。', detail: '最接近的結果排在前面。點單字旁邊的播放鍵可以聽發音。「篩選」可以選課本和課。' },
      shot: 'search', tap: '.dict-search',
      action: async (h) => {
        await h.page.keyboard.type('teacher', { delay: h.video ? 110 : 0 })
        await h.page.waitForSelector('.dict-list li', { timeout: 10000 })
        await h.hold(600)
      },
    },
    {
      caption: 'Back on Tools, tap Camera.',
      detail: 'The Camera reads printed Chinese, like a menu, a sign or a book page. The photo never leaves your phone.',
      zh: { caption: '回到「工具」，點「相機」。', detail: '相機可以讀印刷的中文，例如菜單、招牌或課本。照片不會離開你的手機。' },
      shot: 'camera', tap: '[data-tool="camera"]',
      before: toTools,
    },
    {
      caption: 'Tap Take a photo, or Choose a photo. Here we choose a page from a book.',
      detail: 'The first time, the app downloads the reader and a dictionary, about 7 MB. After that it works without internet.',
      zh: { caption: '點「拍照」或「選擇照片」。這裡選一頁課本。', detail: '第一次使用時，App 會下載讀字工具和字典，大約 7 MB。之後不用網路也能用。' },
      shot: 'photo', highlight: 'label.cam-file:has(input[data-camera="choose"])',
      action: async (h) => {
        const input = await h.page.$('input[data-camera="choose"]')
        await input.uploadFile(PHOTO)
        await h.skip(() => h.page.waitForFunction(() => !document.querySelector('.cam-progress') && (document.querySelector('.cam-word') || document.querySelector('[data-camera="none"]') || document.querySelector('.cam-error')), { timeout: 120000 }))
      },
    },
    {
      caption: 'Every character read is marked. Tap a line to choose just that line.',
      detail: 'You can also brush your finger over the words you want. The words appear under the photo: tap one to see its meaning.',
      zh: { caption: '讀到的每個字都會標出來。點一行，就只選那一行。', detail: '也可以用手指刷過你要的字。單字會出現在照片下面，點一個就能看它的意思。' },
      shot: 'line', tap: '.cam-char[data-line="1"]',
    },
    {
      caption: 'Turn on Pinyin to see the pinyin under every word.',
      zh: { caption: '打開「拼音」，每個單字下面就會出現拼音。' },
      shot: 'pinyin', tap: { text: 'Pinyin', sel: '.cam-switch', exact: true, zh: '拼音' },
    },
    {
      caption: 'Tap plus to zoom in. You can also pinch with two fingers.',
      detail: 'Minus zooms out again. When zoomed in, drag the photo to move around.',
      zh: { caption: '點「+」放大，也可以用兩指縮放。', detail: '點「−」可以縮小。放大時可以拖動照片。', say: '點加號放大，也可以用兩指縮放。' },
      shot: 'zoom', tap: '[data-camera="zoom-in"]',
      action: (h) => h.tap('[data-camera="zoom-in"]'),
    },
    {
      caption: 'Characters missing? Zoom in on them and tap Read this part again.',
      detail: 'The app reads the enlarged part once more. It only adds or corrects characters; the rest stays as it was.',
      zh: { caption: '有字沒讀到？放大那裡，點「重新讀這一部分」。', detail: 'App 會再讀一次放大的部分，只會補上或修正字，其他的不會變。' },
      shot: 'again', tap: '[data-camera="again"]',
      action: (h) => h.skip(() => h.page.waitForSelector('[data-camera="again-note"]', { timeout: 90000 }).catch(() => {})),
    },
    {
      caption: 'Back on Tools, tap Handwriting. Draw one character with your finger.',
      detail: 'The first time, the app downloads the character shapes, about 1 MB.',
      zh: { caption: '回到「工具」，點「手寫」。用手指寫一個字。', detail: '第一次使用時，App 會下載字形資料，大約 1 MB。' },
      shot: 'handwriting', tap: '[data-tool="handwriting"]',
      before: toTools,
      action: async (h) => {
        await h.waitFor('.hw-pad:not(.off)', 30000)
        await writeChar(h, '你')
        await h.page.waitForSelector('[data-candidate="你"]', { timeout: 10000 })
      },
    },
    {
      caption: 'Tap the right one under Closest characters. Its pinyin and meaning are one tap away.',
      detail: 'Undo stroke takes back the last stroke. Write the next character to make a word.',
      zh: { caption: '在「最接近的字」裡點正確的那個字。再點一下就能看拼音和意思。', detail: '「復原一筆」可以收回最後一筆。接著寫下一個字，就能組成詞。' },
      shot: 'pick', tap: '[data-candidate="你"]',
    },
  ],
}
