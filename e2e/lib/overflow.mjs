// Horizontal-overflow check that says WHICH elements stick out, so a CI-only failure (other fonts) is diagnosable.

/** Elements whose right edge passes the viewport, widest-overhang first (max `limit`). */
export async function overflowOffenders(page, limit = 5) {
  return page.evaluate((limit) => {
    const vw = window.innerWidth
    const out = []
    for (const e of document.body.querySelectorAll('*')) {
      const r = e.getBoundingClientRect()
      if (r.width === 0 && r.height === 0) continue
      if (r.right > vw + 0.5) {
        const cls = typeof e.className === 'string' ? e.className : (e.className?.baseVal ?? '')
        out.push({ tag: e.tagName.toLowerCase(), cls: cls.trim().replace(/\s+/g, '.'), width: Math.round(r.width), right: Math.round(r.right), text: (e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) })
      }
    }
    return out.sort((a, b) => b.right - a.right).slice(0, limit)
  }, limit)
}

/** { ok, detail }: ok when the page does not scroll sideways; detail lists the offenders when it does. */
export async function fitsDetail(page) {
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }))
  if (m.sw <= m.vw) return { ok: true, detail: '' }
  const o = await overflowOffenders(page)
  return { ok: false, detail: `scrollWidth ${m.sw} > ${m.vw}; ` + o.map((x) => `${x.tag}.${x.cls} w${x.width} right${x.right} "${x.text}"`).join(' | ') }
}

/** check() wrapper: PASS when the page fits, else FAIL with the widest offenders in the detail. */
export async function checkFits(check, name, page) {
  const { ok, detail } = await fitsDetail(page)
  check(name, ok, detail.slice(0, 380) || detail)
}
