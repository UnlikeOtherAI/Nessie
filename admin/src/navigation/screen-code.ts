// Screen code a navigation is about to need (docs/standards/admin/first-load.md).
//
// A screen's code loads with its lazy route. The router declares those routes
// and sits above this layer, so navigation may not import it
// (scripts/lint-admin-layers.mjs). Associate loaders with the actual route
// elements, so redirects, nested paths and future screens need no second map.
import { isValidElement, type ComponentType, type ReactElement } from 'react'
import { matchRoutes, type RouteObject } from 'react-router-dom'
import type { NavigationLayout } from './layout'

const loaders = new WeakMap<ReactElement, () => void>()
let routes: RouteObject[] = []
let lastIntent: { pathname: string; layout: NavigationLayout; matches: { route: RouteObject }[] } | undefined

export const registerScreenElement = (
  element: ReactElement, component: ComponentType & { preload?: () => void },
): ReactElement => {
  if (component.preload) loaders.set(element, component.preload)
  return element
}

export const registerScreenRoutes = (definitions: RouteObject[]): void => {
  routes = definitions
  lastIntent = undefined
}

/** The router has already matched a committed navigation, including browser Back. */
export const preloadMatchedScreens = (matches: readonly { route: RouteObject }[]): void => {
  for (const { route } of matches) {
    const element = route.element
    if (isValidElement(element)) loaders.get(element)?.()
  }
}

/** Intent receives app-relative destinations, before the router adds the team prefix. */
export const preloadRouteScreenCode = (to: string, layout: NavigationLayout = 'single'): void => {
  if (!to.startsWith('/') || to.startsWith('//')) return
  // Pointer enter, focus and press normally address the same row. Rank the
  // route tree once for that sequence, without keeping a history of targets.
  const pathname = to.replace(/[?#].*$/, '')
  if (lastIntent?.pathname !== pathname || lastIntent.layout !== layout) {
    const matches = matchRoutes(routes, pathname) ?? []
    // A phone stays on the list. The wide rail opens its first detail immediately.
    const target = layout === 'split' && matches.at(-1)?.route.handle?.splitDestination
    const detail = typeof target === 'string' ? matchRoutes(routes, target) : null
    lastIntent = { pathname, layout, matches: detail ?? matches }
  }
  preloadMatchedScreens(lastIntent.matches)
}

let conversationScreenCode: (() => void) | null = null

/** Called once, by the router's lazy-page module, with the conversation screen's loader. */
export const registerConversationScreenCode = (preload: () => void): void => {
  conversationScreenCode = preload
}

/** Start downloading the conversation screen. Nothing happens before the router has loaded. */
export const preloadConversationScreenCode = (): void => {
  conversationScreenCode?.()
}
