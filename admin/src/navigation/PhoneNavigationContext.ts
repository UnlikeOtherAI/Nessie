import { createContext, useContext } from 'react'
import type { BackAction } from './back'
import type { PreviousLocation } from './phone-navigation-ledger'
import type { NavSectionId } from './nav-items'
import type { RedirectOptions, RedirectTarget } from './redirect'
import type { RouteDispatcher } from './route-action'

export type BackOptions = {
  // An explicit return address wins over history: it is the one case where
  // the caller knows more than the ledger (a designer opened from a specific
  // row). Otherwise a real previous entry is popped, else `fallback` replaces.
  returnTo?: string | null
  returnToState?: unknown
  fallback: string
}

export type NavigationHistory = {
  canBack: boolean
  canForward: boolean
  // History controls (the desktop top bar, the iPad toolbar) walk the ledger
  // across sections — which Back never does — but consult the Back registry
  // first, so a toolbar Back over an open owner closes the owner.
  goBack: () => void
  goForward: () => void
}

export type PhoneNavigationApi = {
  open: RouteDispatcher
  // Run Back for the current location through the one resolver.
  performBack: () => void
  // Resolve Back with one caller-owned overlay omitted; other page owners still take precedence.
  performBackExcludingOwner: (id: string) => void
  // The route's own Back — its parent, popping real history when the ledger's
  // previous entry is that parent and replacing otherwise — with no registered
  // owner consulted. For an overlay that *is* a route's presentation (a
  // conversation's Details sheet on `split`): its close must be the route's
  // Back, and asking the one resolver would answer with the overlay itself.
  performRouteBack: () => void
  // A pane can share a route with its parent. Only pop a real adjacent match.
  popIfPrevious: (target: PreviousLocation) => boolean
  performBackAction: (action: BackAction) => void
  // The one Back decision, for the current location (ledger-aware) or for a
  // named pathname (metadata only).
  resolveBackAction: (pathname?: string) => BackAction | null
  hasBack: () => boolean
  // The shared smart Back for screens opened with a return address.
  back: (options: BackOptions) => void
  // A navigation the person did not ask for: replaces, forwards state, waits
  // for the stack to settle, and is dropped if the location moved on.
  redirect: (to: RedirectTarget, options?: RedirectOptions) => void
  // Select a contextual menu row while keeping its menu one browser Back away.
  openFromMenu: (to: string, state: Record<string, unknown>) => void
  history: NavigationHistory
  // Where a section's rail tab goes: the last place visited there this
  // session, else the section root.
  sectionTarget: (section: NavSectionId, root: string) => string
  // Reselect the active tab: no-op at its root, pop/replace home from a detail.
  pressActiveTab: () => void
  // Tap any tab: reselect semantics for the active one, root navigation for
  // the others.
  selectTab: (tabRoot: string) => void
}

export const PhoneNavigationContext = createContext<PhoneNavigationApi | null>(null)

export const usePhoneNavigation = (): PhoneNavigationApi | null => useContext(PhoneNavigationContext)
