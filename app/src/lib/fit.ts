// "One screen" sizing for screens with a fixed top and bottom (guided lessons, practice): the scrolling area gets the
// smallest data-fit level (0 = full size) at which its content fits, and CSS turns the level into a size factor --k.

/** How many smaller levels there are after full size (lesson.css: 1 = 0.86, 2 = 0.74, 3 = 0.64). */
export const FIT_LEVELS = 5

/** True when the element's content is taller than the element (it would scroll). */
export const overflows = (el: HTMLElement) => el.scrollHeight > el.clientHeight + 1

/**
 * Sets el.dataset.fit to the smallest level, from 0 up to `levels`, at which el's content fits; leaves `levels` when even
 * that does not fit (el then scrolls). Returns the level. Synchronous: nothing is painted between the tries.
 */
export function fitLevel(el: HTMLElement, levels: number): number {
  let level = 0
  el.dataset.fit = '0'
  while (overflows(el) && level < levels) {
    level++
    el.dataset.fit = String(level)
  }
  return level
}
