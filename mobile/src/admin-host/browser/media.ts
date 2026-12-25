import { AccessibilityInfo, Appearance, Dimensions } from 'react-native'
import { HostEvent, HostEventTarget } from './events'
import { unavailable } from './unavailable'

/** The widths of `@theme static` in admin/src/styles.css. scripts/check-admin-bundle.mjs compares them. */
const BREAKPOINTS: Record<string, string> = {
  '--breakpoint-sm': '40rem',
  '--breakpoint-md': '48rem',
  '--breakpoint-lg': '64rem',
  '--breakpoint-xl': '80rem',
  '--breakpoint-2xl': '96rem',
}

/** There is no stylesheet. Only the breakpoints, which decide a phone from a tablet, have a value. */
export const hostComputedStyle = () => ({
  getPropertyValue: (name: string): string => BREAKPOINTS[name] ?? '',
})

const ROOT_FONT_SIZE = 16
let reducedMotion = false

const matchesFeature = (name: string, value: string): boolean => {
  const { width, height } = Dimensions.get('window')
  const pixels = Number.parseFloat(value) * (value.endsWith('rem') || value.endsWith('em') ? ROOT_FONT_SIZE : 1)
  switch (name) {
    case 'min-width': return width >= pixels
    case 'max-width': return width <= pixels
    case 'min-height': return height >= pixels
    case 'max-height': return height <= pixels
    case 'orientation': return value === (width > height ? 'landscape' : 'portrait')
    case 'prefers-color-scheme': return value === (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light')
    case 'prefers-reduced-motion': return value === (reducedMotion ? 'reduce' : 'no-preference')
    // Fingers, as in the WebView these screens ran in.
    case 'hover': case 'any-hover': return value === 'none'
    case 'pointer': case 'any-pointer': return value === 'coarse'
    default: return unavailable(`matchMedia (${name})`)
  }
}

/** Evaluates `(feature: value)` joined by `and`, which is every query Admin asks. */
const evaluate = (query: string): boolean => {
  const features = query.split(/\s+and\s+/i).filter(part => !/^(?:only\s+)?(?:screen|all)$/i.test(part.trim()))
  return features.every(part => {
    const feature = /^\(\s*([\w-]+)\s*:\s*([^()]+?)\s*\)$/.exec(part.trim())
    return feature?.[1] && feature[2] ? matchesFeature(feature[1], feature[2]) : unavailable(`matchMedia ${query}`)
  })
}

class HostMediaQueryList extends HostEventTarget {
  private last: boolean

  constructor(readonly media: string) {
    super()
    this.last = evaluate(media)
  }

  get matches(): boolean {
    return evaluate(this.media)
  }

  announce(): void {
    if (this.last === this.matches) return
    this.last = this.matches
    this.dispatchEvent(Object.assign(new HostEvent('change'), { matches: this.last, media: this.media }))
  }
}

const queries = new Map<string, HostMediaQueryList>()

export const hostMatchMedia = (query: string): HostMediaQueryList => {
  const known = queries.get(query) ?? new HostMediaQueryList(query)
  queries.set(query, known)
  return known
}

/** Follows the window, the appearance and the motion setting while a hosted screen is open. */
export const watchMedia = (resized: () => void): (() => void) => {
  const announce = () => { for (const query of queries.values()) query.announce() }
  const setReduced = (value: boolean) => {
    reducedMotion = value
    announce()
  }
  void AccessibilityInfo.isReduceMotionEnabled().then(setReduced)
  // What changed while no screen was open.
  announce()
  const subscriptions = [
    Dimensions.addEventListener('change', () => { announce(); resized() }),
    Appearance.addChangeListener(announce),
    AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced),
  ]
  return () => { for (const subscription of subscriptions) subscription.remove() }
}
