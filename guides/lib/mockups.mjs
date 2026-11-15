// Illustrated (HTML/CSS) pictures for guides that cannot be recorded in the app, such as Safari's Share menu. They are drawn
// from scratch, are NOT screenshots of Safari or Chrome, and every picture carries an "Illustration" ribbon. The browser menus
// differ a little between phone models and versions, so the text next to each picture says what to look for.
import { resolve } from 'node:path'
import { outFor } from './lang.mjs'
import { VIEWPORT } from './stage.mjs'

const CSS = `
*{box-sizing:border-box;margin:0}
body{width:390px;height:844px;overflow:hidden;font:16px/1.3 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;background:#f4f1ea;color:#1c1a17;position:relative}
.ribbon{position:absolute;top:0;left:0;right:0;z-index:50;background:#101828;color:#fff;text-align:center;font:700 14px/1 system-ui;padding:7px 0;letter-spacing:.06em}
.page{position:absolute;top:30px;left:0;right:0;bottom:0;padding:24px 18px}
.brand{font:800 30px/1 system-ui}.brand b{color:#b2261e}
.card{background:#fff;border:1.5px solid #ddd6c8;border-radius:16px;padding:16px;margin-top:16px}
.btn{display:inline-block;background:#b2261e;color:#fff;border-radius:10px;padding:12px 40px;font-weight:700;margin-top:10px}
.tap{outline:5px solid #ff3b30;outline-offset:3px;border-radius:12px;position:relative}
.tap::after{content:"TAP HERE";position:absolute;white-space:nowrap;background:#ff3b30;color:#fff;font:800 13px/1 system-ui;padding:5px 8px;border-radius:7px;left:50%;transform:translateX(-50%);top:-34px;z-index:60}
.tap.below::after{top:auto;bottom:-34px}
.tap.left::after{left:0;transform:none}.tap.right::after{left:auto;right:0;transform:none}
.sf-bar{position:absolute;left:0;right:0;bottom:0;background:#e9e7e2;padding:10px 14px 26px;z-index:5}
.sf-url{background:#fff;border-radius:12px;text-align:center;padding:12px;font-weight:600;margin-bottom:12px}
.sf-icons{display:flex;justify-content:space-around;align-items:center}.sf-icons span{width:46px;height:40px;display:flex;align-items:center;justify-content:center;font-size:26px;color:#2a6fdb}
.sheet{position:absolute;left:0;right:0;bottom:0;background:#f2f2f7;border-radius:20px 20px 0 0;padding:14px 14px 30px;z-index:20;box-shadow:0 -10px 40px rgba(0,0,0,.3)}
.sheet h4{text-align:center;font-size:15px;margin-bottom:10px}
.row{background:#fff;padding:15px 16px;display:flex;justify-content:space-between;align-items:center;font-size:17px;border-bottom:1px solid #e5e5ea}
.row:first-of-type{border-radius:12px 12px 0 0}.row:last-of-type{border-radius:0 0 12px 12px;border:0}
.dim{position:absolute;inset:30px 0 0 0;background:rgba(0,0,0,.35);z-index:10}
.dialog{position:absolute;left:14px;right:14px;top:80px;background:#f2f2f7;border-radius:16px;z-index:20;overflow:hidden}
.dialog .hd{display:flex;justify-content:space-between;padding:16px;font-weight:700;background:#fff}
.dialog .hd .l{color:#2a6fdb;font-weight:500}.dialog .hd .r{color:#2a6fdb}
.app{display:flex;gap:14px;align-items:center;background:#fff;margin:16px;border-radius:12px;padding:12px}
.ico{width:60px;height:60px;border-radius:14px;background:#b2261e;color:#fff;font:800 24px/60px system-ui;text-align:center}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:26px 8px;padding:30px 18px;text-align:center;font-size:12px}
.grid .ico{margin:0 auto 6px;background:#9aa3b2;font-size:0}.grid .ico.tc{background:#b2261e;font:800 24px/60px system-ui;color:#fff}
.wall{position:absolute;inset:30px 0 0 0;background:linear-gradient(160deg,#3b5bdb,#9c36b5)}
.wall .grid{color:#fff}
.ch-bar{position:absolute;top:30px;left:0;right:0;background:#fff;padding:10px 12px;display:flex;gap:10px;align-items:center;border-bottom:1px solid #ddd;z-index:5}
.ch-url{flex:1;background:#eef0f3;border-radius:20px;padding:10px 14px;font-weight:600}
.ch-dots{font:800 26px/1 system-ui;padding:6px 12px}
.menu{position:absolute;right:10px;top:84px;width:290px;background:#fff;border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.35);z-index:20;padding:6px 0}
.menu div{padding:15px 18px;font-size:17px}
.modal{position:absolute;left:24px;right:24px;top:240px;background:#fff;border-radius:24px;padding:24px;z-index:20;box-shadow:0 10px 40px rgba(0,0,0,.4)}
.modal h4{font-size:21px;margin-bottom:14px}.modal .actions{display:flex;justify-content:flex-end;gap:26px;margin-top:22px;font-weight:700;color:#1a73e8}
.wrap{position:absolute;inset:0}
`

const safari = (extra = '') => `
<div class="sf-bar">${extra || `<div class="sf-url">🔒 tctrainer.app</div><div class="sf-icons"><span>‹</span><span>›</span><span>⬆</span><span>📖</span><span>⧉</span></div>`}</div>`
const sfBarShare = `<div class="sf-bar"><div class="sf-url">🔒 tctrainer.app</div><div class="sf-icons"><span>‹</span><span>›</span><span class="tap" style="width:46px">⬆</span><span>📖</span><span>⧉</span></div></div>`
const appPage = `<div class="page"><div class="brand"><b>TC</b> Trainer</div><div class="card"><strong>Start here</strong><p style="margin-top:6px">Book 1 · Lesson 1</p><span class="btn">Start</span></div></div>`
const ios = (body) => `<div class="wrap">${body}</div>`
const homeScreen = (hl) => `<div class="wall"><div class="grid">${['Mail', 'Maps', 'Photos', 'Camera', 'Clock', 'Notes', 'Phone', 'Safari'].map((n) => `<div><div class="ico"></div>${n}</div>`).join('')}<div><div class="ico tc ${hl ? 'tap below' : ''}">TC</div>TC Trainer</div></div></div>`

export const MOCKS = {
  'ios-open': ios(appPage + safari()),
  'ios-share': ios(appPage + sfBarShare),
  'ios-sheet': ios(`${appPage}<div class="dim"></div><div class="sheet"><h4>tctrainer.app</h4>
    <div class="row"><span>Copy</span><span>⧉</span></div><div class="row"><span>Add to Bookmarks</span><span>📖</span></div>
    <div class="row tap" style="margin:18px 0"><span><b>Add to Home Screen</b></span><span>⊞</span></div><div class="row"><span>Find on Page</span><span>🔍</span></div></div>`),
  'ios-add': ios(`${appPage}<div class="dim"></div><div class="dialog"><div class="hd"><span class="l">Cancel</span><span>Add to Home Screen</span><span class="r tap below right">Add</span></div>
    <div class="app"><div class="ico">TC</div><div><b>TC Trainer</b><br><span style="color:#666">tctrainer.app</span></div></div></div>`),
  'ios-home': ios(homeScreen(true)),
  'and-open': ios(`<div class="ch-bar"><div class="ch-url">🔒 tctrainer.app</div><div class="ch-dots tap left">⋮</div></div><div style="position:absolute;top:60px;left:0;right:0;bottom:0">${appPage}</div>`),
  'and-menu': ios(`<div class="ch-bar"><div class="ch-url">🔒 tctrainer.app</div><div class="ch-dots">⋮</div></div><div style="position:absolute;top:60px;left:0;right:0;bottom:0">${appPage}</div><div class="dim"></div>
    <div class="menu"><div>New tab</div><div>History</div><div class="tap" style="margin:14px 8px;padding:15px 10px"><b>Install app</b></div><div>Share…</div><div>Settings</div></div>`),
  'and-install': ios(`${appPage}<div class="dim"></div><div class="modal"><h4>Install app?</h4><div class="app" style="margin:0;padding:0"><div class="ico">TC</div><div><b>TC Trainer</b><br><span style="color:#666">tctrainer.app</span></div></div>
    <div class="actions"><span>Cancel</span><span class="tap below" style="padding:2px 10px">Install</span></div></div>`),
  'and-home': ios(homeScreen(true)),
}

/** Renders every step of an illustrated storyboard: step.mock names a picture in MOCKS (or is raw HTML). */
export async function renderMock(browser, sb, lang = 'en') {
  const SHOTS = outFor(lang).shots
  const ribbon = lang === 'zh-TW' ? '示意圖 · 你的手機看起來可能有點不一樣' : 'ILLUSTRATION · YOUR PHONE MAY LOOK A LITTLE DIFFERENT'
  const page = await browser.newPage()
  await page.setViewport(VIEWPORT)
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }])
  for (const st of sb.steps) {
    if (!st.shot) continue
    const body = MOCKS[st.mock] ?? st.mock
    if (!body) throw new Error(`${sb.id}: unknown mock "${st.mock}"`)
    await page.setContent(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>${CSS}</style><body><div class="ribbon">${ribbon}</div>${body}</body>`)
    await page.screenshot({ path: resolve(SHOTS, `${sb.id}-${st.shot}.jpg`), type: 'jpeg', quality: 88 })
  }
  await page.close()
}
