// Hearts with two states: the first mistake on a heart cracks it, the next breaks it (five hearts = ten tries).
// Driven by two wrong answers on a fresh lesson (the new word's drill comes straight back, so both are the same step).
// Covers: icons (inline SVG, 5 of them, some cracked), data-state / data-anim attributes, the aria label and the polite
// announcement in tries left, the feedback sheet wording, the animation (real motion: crack and shatter keyframes, about
// 0.7 s) and prefers-reduced-motion (no animation, just the new state), 320/390 in light and dark with no overflow.
import { check, clickText, env, exists, guidedUp, heartsLabel, heartsNow, newPage, openLessonPage, overflow, playRun, shot, wait } from './harness.mjs'

const state = (page) => page.evaluate(() => {
  const hearts = [...document.querySelectorAll('.gl-hearts .gl-heart')]
  const bar = document.querySelector('.gl-top')
  const shards = [...document.querySelectorAll('.gl-shard')]
  const r = document.querySelector('.gl-hearts')?.getBoundingClientRect()
  return {
    states: hearts.map((h) => h.dataset.state),
    anims: hearts.map((h) => h.dataset.anim ?? null),
    svgs: hearts.filter((h) => h.querySelector('svg')).length,
    cracks: document.querySelectorAll('.gl-heart-crack').length,
    shards: shards.length,
    shardAnim: shards[0] ? getComputedStyle(shards[0]).animationName + '/' + getComputedStyle(shards[0]).animationDuration : null,
    crackAnim: document.querySelector('.gl-heart-crack') ? getComputedStyle(document.querySelector('.gl-heart-crack')).animationName : null,
    wiggle: document.querySelector('.gl-heart[data-anim="crack"] .gl-heart-svg') ? getComputedStyle(document.querySelector('.gl-heart[data-anim="crack"] .gl-heart-svg')).animationName : null,
    tries: Number(document.querySelector('.gl-hearts')?.dataset.tries),
    label: document.querySelector('.gl-hearts')?.getAttribute('aria-label'),
    live: document.querySelector('.gl-sr')?.textContent ?? '',
    sheet: document.querySelector('.gl-sheet')?.innerText.replace(/\n+/g, ' | ') ?? '',
    barRight: bar ? bar.getBoundingClientRect().right : 0,
    heartsRight: r ? r.right : 0,
    iw: innerWidth,
  }
})

async function twoMistakes(ctx, { width, height, scheme, reduced }) {
  const tag = `hearts (${width}, ${scheme}, ${reduced ? 'reduced motion' : 'motion'})`
  const page = await newPage(ctx, { width, height, scheme, reduceMotion: reduced, tag: `H${width}${scheme}${reduced ? 'r' : 'm'}` })
  await openLessonPage(page, env.target.book, env.target.lesson)
  if (await exists(page, '.guided-card .secondary')) await page.click('.guided-card .secondary')
  else await page.click('.guided-card .primary')
  await guidedUp(page)
  let s
  // Mistake 1: cracks the first heart.
  await playRun(page, { prefix: 'hearts', overflow: false, shots: false, stopAfter: 1, dialogueDone: false, decide: () => 'wrong' })
  await wait(120)
  s = await state(page)
  check(`${tag}: five heart icons (inline SVG); one mistake leaves 9 of the 10 tries`, s.svgs === 5 && s.tries === 9, JSON.stringify(s))
  check(`${tag}: the first mistake CRACKS the first heart (state cracked, a crack drawn across it)`, s.states.join() === 'cracked,full,full,full,full' && s.cracks === 1 && s.anims[0] === 'crack', JSON.stringify([s.states, s.anims, s.cracks]))
  check(`${tag}: the label counts hearts and tries ("5 of 5 hearts, 1 cracked, 9 tries left")`, s.label === '5 of 5 hearts, 1 cracked, 9 tries left', s.label)
  check(`${tag}: it is announced in tries left, and the sheet says the heart cracked`, /Heart cracked\. 9 tries left\.$/.test(s.live) && /Your heart cracked\./.test(s.sheet), JSON.stringify([s.live, s.sheet]))
  if (reduced) check(`${tag}: with reduced motion nothing animates (the heart just changes)`, (s.wiggle ?? 'none') === 'none' && (s.crackAnim ?? 'none') === 'none')
  else check(`${tag}: the cracking heart wiggles, then the crack draws across it`, /gl-wiggle/.test(s.wiggle ?? '') && /gl-crack/.test(s.crackAnim ?? ''), JSON.stringify([s.wiggle, s.crackAnim]))
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot(page, `hearts-${width}-${scheme}-cracked`)
  const o1 = await overflow(page)
  check(`${tag}: the top bar and hearts fit the screen (no overflow)`, o1.sw <= o1.iw && s.heartsRight <= s.iw + 0.5 && s.barRight <= s.iw + 0.5, JSON.stringify([o1, s.heartsRight, s.barRight]))
  // Mistake 2 (the same step comes straight back): breaks that heart.
  await playRun(page, { prefix: 'hearts', overflow: false, shots: false, stopAfter: 1, dialogueDone: false, decide: () => 'wrong' })
  await wait(120)
  s = await state(page)
  check(`${tag}: the second mistake on it BREAKS it: an empty slot, 8 tries left, announced`, s.states.join() === 'broken,full,full,full,full' && s.tries === 8 && s.label === '4 of 5 hearts, 8 tries left' && /Heart broken\. 8 tries left\.$/.test(s.live) && /Your heart broke\./.test(s.sheet), JSON.stringify([s.states, s.tries, s.label, s.live, s.sheet]))
  if (reduced) check(`${tag}: with reduced motion the heart just becomes empty (no flying pieces animate)`, s.shards === 0 || /^none/.test(s.shardAnim ?? 'none'), JSON.stringify([s.shards, s.shardAnim]))
  else check(`${tag}: the broken heart shatters: 6 pieces fly out and fade in under 0.8 s`, s.anims[0] === 'shatter' && s.shards === 6 && /^gl-fly\/(0\.[67]\d*)s$/.test(s.shardAnim ?? ''), JSON.stringify([s.anims, s.shards, s.shardAnim]))
  await page.evaluate(() => window.scrollTo(0, 0))
  await shot(page, `hearts-${width}-${scheme}-broken`)
  const o2 = await overflow(page)
  check(`${tag}: still no overflow after the heart broke`, o2.sw <= o2.iw && s.heartsRight <= s.iw + 0.5, JSON.stringify([o2, s.heartsRight]))
  check(`${tag}: heartsNow (tries) agrees`, (await heartsNow(page)) === 8 && /^4 of 5 hearts/.test((await heartsLabel(page)) ?? ''))
  await clickText(page, 'Continue', '.gl-continue').catch(() => {})
  await page.close()
}

export async function hearts(ctx) {
  console.log('\n== Hearts: crack, break, ten tries ==')
  await twoMistakes(ctx, { width: 390, height: 844, scheme: 'light', reduced: false })
  await twoMistakes(ctx, { width: 320, height: 640, scheme: 'dark', reduced: false })
  await twoMistakes(ctx, { width: 320, height: 640, scheme: 'light', reduced: true })
  await twoMistakes(ctx, { width: 390, height: 844, scheme: 'dark', reduced: true })
}
