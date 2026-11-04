// Page-side overlay: the big caption, the tap dot/ring and the static highlight used in screenshots. It is injected before the
// app's own scripts (evaluateOnNewDocument), so it survives reloads. Nothing here takes pointer events, so it never changes
// what a tap hits. This function is serialised and runs in the page: it must not use anything from this module.
export function installOverlay({ enabled }) {
  const CSS = `
  #g-cap{position:fixed;left:10px;right:10px;z-index:2147483647;pointer-events:none;box-sizing:border-box;
    background:#101828;color:#fff;border:3px solid #fff;border-radius:18px;padding:14px 16px;
    font:700 28px/1.25 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;text-align:center;
    box-shadow:0 6px 24px rgba(0,0,0,.35);opacity:0;transform:translateY(8px);transition:opacity .25s,transform .25s}
  #g-cap.on{opacity:1;transform:none}
  #g-cap small{display:block;font:700 18px/1.2 system-ui,sans-serif;color:#ffd166;margin-bottom:4px;letter-spacing:.04em}
  #g-ring{position:fixed;z-index:2147483646;pointer-events:none;width:84px;height:84px;margin:-42px 0 0 -42px;border-radius:50%;
    border:6px solid #ff3b30;background:rgba(255,59,48,.22);opacity:0;transform:scale(.35)}
  #g-ring.go{animation:g-ring .75s ease-out forwards}
  @keyframes g-ring{0%{opacity:1;transform:scale(.35)}55%{opacity:1;transform:scale(1)}100%{opacity:0;transform:scale(1.5)}}
  #g-dot{position:fixed;z-index:2147483646;pointer-events:none;width:26px;height:26px;margin:-13px 0 0 -13px;border-radius:50%;
    background:#ff3b30;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.4);opacity:0;transition:opacity .15s}
  #g-dot.on{opacity:.95}
  .g-hl{outline:5px solid #ff3b30 !important;outline-offset:3px !important;border-radius:10px}`
  const mount = () => {
    if (document.getElementById('g-cap') || !document.documentElement) return
    const st = document.createElement('style'); st.id = 'g-style'; st.textContent = CSS
    const cap = document.createElement('div'); cap.id = 'g-cap'; cap.setAttribute('aria-hidden', 'true')
    const ring = document.createElement('div'); ring.id = 'g-ring'
    const dot = document.createElement('div'); dot.id = 'g-dot'
    document.documentElement.append(st, cap, ring, dot)
  }
  window.__g = {
    enabled,
    mount,
    caption(text, { step = '', pos = 'bottom' } = {}) {
      mount()
      const cap = document.getElementById('g-cap')
      if (!enabled || !text) { cap.classList.remove('on'); return }
      cap.innerHTML = ''
      if (step) { const s = document.createElement('small'); s.textContent = step; cap.append(s) }
      cap.append(document.createTextNode(text))
      if (pos === 'top') {
        const bar = document.querySelector('.gl-top')
        cap.style.top = (bar ? Math.round(bar.getBoundingClientRect().bottom) + 6 : 10) + 'px'; cap.style.bottom = 'auto'
      } else {
        const tabs = document.querySelector('nav.tabs')
        const lift = tabs ? Math.round(innerHeight - tabs.getBoundingClientRect().top) + 8 : 14
        cap.style.bottom = lift + 'px'; cap.style.top = 'auto'
      }
      cap.classList.add('on')
    },
    point(x, y) { mount(); const d = document.getElementById('g-dot'); d.style.left = x + 'px'; d.style.top = y + 'px'; if (enabled) d.classList.add('on') },
    tapped(x, y) {
      mount()
      const r = document.getElementById('g-ring'); const d = document.getElementById('g-dot')
      d.classList.remove('on')
      if (!enabled) return
      r.style.left = x + 'px'; r.style.top = y + 'px'; r.classList.remove('go'); void r.offsetWidth; r.classList.add('go')
    },
    highlight(el) { document.querySelectorAll('.g-hl').forEach((e) => e.classList.remove('g-hl')); if (el) el.classList.add('g-hl') },
  }
  if (document.documentElement) mount(); else document.addEventListener('DOMContentLoaded', mount)
}
