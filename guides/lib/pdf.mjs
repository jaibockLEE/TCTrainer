// PDFs: one per guide plus the Learner and Teacher booklets. Plain HTML + print CSS rendered by headless Chrome (page.pdf with
// tagged:true, so the PDF has a structure tree for screen readers, selectable text, a document title and image alt text).
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { OUT_PDF, SHOTS, SITE, WORK, findFfmpeg } from './env.mjs'
import { AUDIENCE_LABEL, COMBINED } from './manifest.mjs'

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const CSS = `
@page{size:A4;margin:16mm 15mm 20mm}
*{box-sizing:border-box}
html{font-family:Arial,"Segoe UI",Helvetica,sans-serif;color:#111;background:#fff}
body{margin:0;font-size:15pt;line-height:1.4}
h1{font-size:34pt;line-height:1.1;margin:0 0 6mm;color:#8f1d17}
h2{font-size:24pt;line-height:1.15;margin:0 0 3mm;color:#8f1d17;break-after:avoid}
.aud{font-size:15pt;font-weight:700;color:#333;margin:0 0 4mm}
.lead{font-size:17pt;margin:0 0 7mm}
.note{border:2px solid #111;border-radius:3mm;padding:3.5mm 5mm;font-size:14pt;margin:0 0 7mm;background:#f4f1ea}
.guide{break-before:page}.guide:first-of-type{break-before:auto}
.step{display:flex;gap:6mm;align-items:flex-start;margin:0 0 7mm;break-inside:avoid;page-break-inside:avoid}
.num{flex:none;width:14mm;height:14mm;border-radius:50%;background:#8f1d17;color:#fff;font-weight:800;font-size:20pt;line-height:14mm;text-align:center}
.txt{flex:1;min-width:0}
.cap{font-size:19pt;font-weight:700;line-height:1.25;margin:0 0 2mm}
.det{font-size:15pt;margin:0}
.pic{flex:none;width:52mm}
.pic img{display:block;width:52mm;border:1.2mm solid #111;border-radius:5mm}
.cover{break-after:page;padding-top:20mm}
.cover .brand{font-size:20pt;font-weight:800;margin-bottom:14mm}
.cover .brand b{color:#8f1d17}
.toc{font-size:17pt;line-height:1.6;padding-left:9mm}
.url{font-weight:700}
`

/** Printing at about 240 dpi needs far fewer pixels than the 2x phone screenshot: scale to 480 px wide (keeps the PDFs small). */
function forPrint(file) {
  const dir = resolve(WORK, 'pdfimg'); mkdirSync(dir, { recursive: true })
  const out = resolve(dir, file.split(/[\/]/).pop())
  const r = spawnSync(findFfmpeg(), ['-y', '-loglevel', 'error', '-i', file, '-vf', 'scale=480:-2:flags=lanczos', '-q:v', '5', out])
  return r.status === 0 ? out : file
}

function stepHtml(id, s, i) {
  const file = s.shot ? resolve(SHOTS, `${id}-${s.shot}.jpg`) : null
  const img = file && existsSync(file)
    ? `<div class="pic"><img alt="${esc('Screenshot for step ' + (i + 1) + ': ' + s.caption)}" src="data:image/jpeg;base64,${readFileSync(forPrint(file)).toString('base64')}"></div>` : ''
  return `<section class="step"><div class="num" aria-hidden="true">${i + 1}</div><div class="txt"><p class="cap"><span class="sr">Step ${i + 1}. </span>${esc(s.caption)}</p>${s.detail ? `<p class="det">${esc(s.detail)}</p>` : ''}</div>${img}</section>`
}

function guideHtml(b, { cover = true } = {}) {
  const intro = b.mock
    ? `<p class="note">These pictures are drawings that show roughly what you will see. Your phone may look a little different. Read the words next to each picture.</p>`
    : `<p class="note">Watch the short silent video with big captions in the app: Settings, then Help and guides. These pages show the same steps.</p>`
  return `<article class="guide"><h2>${esc(b.title)}</h2><p class="aud">${esc(b.audienceLabel ?? AUDIENCE_LABEL[b.audience])}</p><p class="lead">${esc(b.summary)}</p>${intro}${b.steps.map((s, i) => stepHtml(b.id, s, i)).join('')}</article>`
}

const doc = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}.sr{position:absolute;left:-9999px}</style></head><body>${body}</body></html>`

const footer = `<div style="font:11pt Arial,sans-serif;color:#222;width:100%;text-align:center">TC Trainer &nbsp;·&nbsp; ${SITE} &nbsp;·&nbsp; page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`

async function pdf(browser, html, out, title) {
  const page = await browser.newPage()
  await page.setContent(html, { waitUntil: 'load' })
  await page.emulateMediaType('print')
  await page.pdf({
    path: out, format: 'A4', printBackground: true, tagged: true, outline: true, displayHeaderFooter: true,
    headerTemplate: '<span></span>', footerTemplate: footer, margin: { top: '16mm', bottom: '20mm', left: '15mm', right: '15mm' },
  })
  await page.close()
  void title
}

export async function buildPdfs(browser, boards, manifest) {
  const cover = (title, sub) => `<section class="cover"><div class="brand"><b>TC</b> Trainer</div><h1>${esc(title)}</h1><p class="lead">${esc(sub)}</p><p class="lead">Website: <span class="url">${SITE}</span></p></section>`
  for (const b of boards) {
    const html = doc(`${b.title} - TC Trainer`, `<h1>${esc(b.title)}</h1><p class="aud">TC Trainer user guide</p>` + guideHtml(b).replace('<h2>', '<h2 hidden>'))
    await pdf(browser, html, resolve(OUT_PDF, `${b.id}.pdf`), b.title)
  }
  for (const c of COMBINED) {
    const sel = boards.filter((b) => c.audiences.includes(b.audience))
    const missing = sel.filter((b) => b.steps.some((s) => s.shot && !existsSync(resolve(SHOTS, `${b.id}-${s.shot}.jpg`))))
    if (missing.length) { console.log(`  skipped ${c.id}.pdf: no screenshots yet for ${missing.map((m) => m.id).join(', ')} (run the full generator once)`); continue }
    const toc = `<h2>In this booklet</h2><ol class="toc">${sel.map((b) => `<li>${esc(b.title)}</li>`).join('')}</ol>`
    const html = doc(`${c.title} - TC Trainer`, cover(c.title, c.summary) + toc + sel.map((b) => guideHtml(b)).join(''))
    await pdf(browser, html, resolve(OUT_PDF, `${c.id}.pdf`), c.title)
  }
  void manifest
}
