import { turnToPart } from './html-links'

/** How much of the way to the writing point one frame covers. */
const EASE = 0.16
/** A page that moved further than this was scrolled by the person, not by us: slowly is scrolling too. */
const OWN_MOVE = 1

export type PageFollower = {
  /** Brings this element into view, unless the person has scrolled away. */
  to: (element: Element, place: 'end' | 'middle') => void
  toTop: () => void
  /** Shows the part of the page with this id, one that is hidden until a link leads to it. */
  turnTo: (id: string) => void
  resume: () => void
  stop: () => void
}

/**
 * Keeps the place being written in view. The person's own scrolling always
 * wins: from then on the page stays where they put it until they ask to follow
 * again. It is told from the scroll position alone, because a page without
 * scripts does not report wheel or touch events in every browser.
 */
export const createPageFollower = (view: Window, onChange: (following: boolean) => void): PageFollower => {
  // A picture that loads above would move the page by itself, which reads as the person scrolling.
  const still = new (view as Window & typeof globalThis).CSSStyleSheet()
  still.replaceSync('html { overflow-anchor: none }')
  view.document.adoptedStyleSheets = [still]
  let following = true
  let placed = view.scrollY
  let goal = placed
  let frame = 0
  const root = view.document.documentElement
  const set = (next: boolean): void => {
    if (following === next) return
    following = next
    onChange(next)
  }
  const moved = (): boolean => {
    const furthest = Math.max(0, root.scrollHeight - view.innerHeight)
    // A page that became shorter moves by itself.
    if (placed > furthest) placed = view.scrollY
    return Math.abs(view.scrollY - placed) > OWN_MOVE
  }
  const step = (): void => {
    frame = 0
    if (!following) return
    if (moved()) return set(false)
    const left = goal - placed
    // Never less than a pixel: a browser that keeps whole ones would stay short of the goal for good.
    const next = Math.abs(left) < 2 ? goal : placed + Math.sign(left) * Math.max(1, Math.abs(left) * EASE)
    view.scrollTo({ top: next, behavior: 'instant' })
    const from = placed
    placed = view.scrollY
    // A page that became shorter stops where it ends.
    if (next !== goal && placed !== from) frame = requestAnimationFrame(step)
  }
  const turn = (id: string): void => {
    turnToPart(view, `#${id}`)
    view.scrollTo({ top: 0, behavior: 'instant' })
    placed = view.scrollY
    goal = placed
  }
  const go = (top: number): void => {
    goal = Math.min(Math.max(0, top), Math.max(0, root.scrollHeight - view.innerHeight))
    if (following && moved()) set(false)
    if (following && !frame) frame = requestAnimationFrame(step)
  }
  return {
    to: (element, place) => {
      const box = element.getBoundingClientRect()
      const top = view.scrollY + box.top
      if (place === 'middle') return go(top - Math.max(24, (view.innerHeight - box.height) / 2))
      const end = top + box.height - view.innerHeight * 0.8
      // Half a tag lays out differently from the whole one: writing does not go back up for that.
      if (end > goal || goal - end > view.innerHeight) go(end)
    },
    toTop: () => {
      if (following && view.location.hash) turn('')
      go(0)
    },
    turnTo: (id) => {
      if (!following || moved()) return set(false)
      turn(id)
    },
    resume: () => {
      placed = view.scrollY
      set(true)
      frame ||= requestAnimationFrame(step)
    },
    stop: () => {
      if (frame) cancelAnimationFrame(frame)
      frame = 0
    },
  }
}

/**
 * The part of the page written last. Each section brings its own styles, and
 * those have no place on the page: following them would lead away from it.
 */
export const writtenLast = (touched: readonly Element[]): Element | undefined =>
  touched.filter((element) => !element.closest('head, style, script, template')).at(-1)

/** Elements that stand inside no other element of the same list. */
const outermost = (elements: readonly Element[]): Element[] =>
  elements.filter((element) => !elements.some((other) => other !== element && other.contains(element)))
const innermost = (elements: readonly Element[]): Element[] =>
  elements.filter((element) => !elements.some((other) => other !== element && element.contains(other)))

/** What has just been written eases in, once. `calm`: the person asked for less movement. */
export const revealWritten = (elements: readonly Element[], known: WeakSet<Element>, calm: boolean): void => {
  const added = outermost(elements).filter((element) => !known.has(element))
  for (const element of elements) known.add(element)
  if (calm) return
  for (const element of added) {
    element.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
      { duration: 320, easing: 'ease-out' })
  }
}

/** Rings what an edit changed, so a small change on a long page is not missed. */
export const markChanged = (elements: readonly Element[], color: string, calm: boolean): void => {
  for (const element of innermost(elements)) {
    element.animate([
      { outline: `2px solid ${color}`, outlineOffset: '3px' },
      { outline: `2px solid ${color}`, outlineOffset: '3px', offset: 0.6 },
      { outline: '2px solid transparent', outlineOffset: '3px' },
    ], { duration: calm ? 1 : 1_800, easing: 'ease-out' })
  }
}
