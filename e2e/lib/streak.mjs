// The streak fire (app components/FireBar.tsx + ComboBadge.tsx): a probe that reads the burning progress bar and the
// streak moment from the page, and the tiers the app should show (a copy of lib/combo.ts fireOf, so a change there must
// be made here too). Used by the lesson harness (playRun), the Sentences suite and practice sessions (practicesfx).

/** Expected fire tier at a streak: none below 5, then yellow 5-9, orange 10-14, red 15-19, purple 20-24, blue 25+. */
export const tierOf = (n) => (n >= 25 ? 'blue' : n >= 20 ? 'purple' : n >= 15 ? 'red' : n >= 10 ? 'orange' : n >= 5 ? 'yellow' : null)

/** Runs in the page: the bar's streak state and the streak moment overlay (null when not shown). */
export function streakProbe() {
  const bar = document.querySelector('[data-fire-bar]')
  const chip = document.querySelector('[data-testid=fire-chip]')
  const b = document.querySelector('[data-testid=combo-badge]')
  const t = b?.querySelector('[data-testid=combo-title]')
  const cs = (e) => (e ? getComputedStyle(e) : null)
  const glow = bar?.querySelector('.gl-glow')
  const fire = bar?.querySelector('.gl-fire')
  const jet = b?.querySelector('.burst-jet')
  const r = t?.getBoundingClientRect()
  return {
    bar: bar ? {
      streak: Number(bar.dataset.streak), fire: bar.dataset.fire ?? null, level: Number(bar.dataset.fireLevel),
      chip: chip ? chip.textContent.trim() : null, now: Number(bar.getAttribute('aria-valuenow')), role: bar.getAttribute('role'),
      fireOpacity: fire ? cs(fire).opacity : null, glowAnim: glow ? cs(glow).animationName : null,
      fireColour: cs(bar).getPropertyValue('--fire-b').trim(),
    } : null,
    badge: b && t ? {
      n: Number(b.dataset.combo), fire: b.dataset.fire ?? null, text: t.textContent.trim(),
      live: document.querySelector('[data-testid=combo-live]')?.textContent ?? '',
      left: r.left, right: r.right, top: r.top, bottom: r.bottom, cx: r.left + r.width / 2, cy: r.top + r.height / 2,
      iw: innerWidth, ih: innerHeight, sw: document.documentElement.scrollWidth,
      position: cs(b).position, pointer: cs(b).pointerEvents, titlePointer: cs(t).pointerEvents,
      titleAnim: cs(t).animationName, titleColour: cs(t).color, fireColour: cs(b).getPropertyValue('--fire-b').trim(),
      jet: !!jet && cs(jet).display !== 'none', jetAnim: jet?.firstElementChild ? cs(jet.firstElementChild).animationName : null,
      embers: [...b.querySelectorAll('.burst-ember')].filter((e) => cs(e.parentElement).display !== 'none').length,
    } : null,
  }
}

/** The badge is a centred overlay that takes no taps and fits the screen (no sideways scroll). */
export const badgePlaced = (c) => !!c && c.position === 'fixed' && c.pointer === 'none' && c.titlePointer === 'none'
  && Math.abs(c.cx - c.iw / 2) <= 2 && c.left >= 0 && c.right <= c.iw && c.top > 0 && c.bottom < c.ih && c.sw <= c.iw
  && c.cy > c.ih * 0.25 && c.cy < c.ih * 0.6
