// E2E_FIT_AUDIT=1: measures, while the suites run, how far each screen overflows one phone screen (page scroll height minus
// the window height), so screens that need scrolling can be found and fixed. Off by default; costs nothing when off.
// Results: artifacts/fit-audit.json, one row per screen signature (width | tab | first content element | heading), worst
// overflow seen, sorted worst first. A signature is approximate: it names the screen, not every state of it.
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

const worst = new Map()
let hooked = false

export async function attachFitAudit(page, artifacts) {
  if (!process.env.E2E_FIT_AUDIT) return
  if (!hooked) {
    hooked = true
    process.on('exit', () => {
      const rows = [...worst.entries()].map(([screen, over]) => ({ screen, over })).sort((a, b) => b.over - a.over)
      writeFileSync(resolve(artifacts, 'fit-audit.json'), JSON.stringify(rows, null, 1))
    })
  }
  await page.exposeFunction('__fitReport', (sig, over) => { if (over > (worst.get(sig) ?? -Infinity)) worst.set(sig, over) }).catch(() => {})
  await page.evaluateOnNewDocument(() => {
    setInterval(() => {
      try {
        if (!document.body) return
        const el = document.querySelector('.gl-body > *') || document.querySelector('.review') || document.querySelector('main > *') || document.querySelector('.app > section')
        const tab = document.querySelector('nav.tabs [aria-current="page"]')?.textContent ?? '-'
        const cls = el ? `${el.tagName.toLowerCase()}.${[...el.classList].slice(0, 3).join('.')}` : 'none'
        const head = [...document.querySelectorAll('.gl-body h2, .gl-body h3, .review-title, main h2, main h3')].find((x) => !x.closest('dialog'))
        const sub = document.querySelector('.gl-body > * > *')
        const h = `${(head?.textContent ?? '').trim().slice(0, 30)}${sub ? ` [${[...sub.classList].slice(0, 2).join('.')}]` : ''}`
        // The page's own overflow, or that of a one-screen area that scrolls by itself (its content did not fit).
        const page = document.documentElement.scrollHeight - window.innerHeight
        const inner = Math.max(0, ...[...document.querySelectorAll('.gl-body, .tool-scroll, .fit-scroll, .review > .card')].map((e) => e.scrollHeight - e.clientHeight))
        const fit = document.querySelector('[data-fit]')?.getAttribute('data-fit')
        window.__fitReport?.(`${window.innerWidth}x${window.innerHeight} | ${tab} | ${cls} | ${h}${fit ? ` fit=${fit}` : ''}${inner > 1 ? ' (inner)' : ''}`, Math.round(Math.max(page, inner)))
      } catch { /* page going away */ }
    }, 500)
  })
}
