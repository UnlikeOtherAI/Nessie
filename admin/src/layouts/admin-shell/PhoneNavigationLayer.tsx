import { NavigationType, UNSAFE_LocationContext } from 'react-router-dom'
import { adminQueryClient } from '../../providers/QueryProvider'
import { useCallback, useEffect, useRef, useState, type ContextType, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import { OverlayLayerProvider } from '../../navigation/overlay-layer'
import { ScreenBarLayerProvider } from '../../navigation/ScreenBarLayer'
import { usePullToRefresh } from '../../navigation/pull-to-refresh'
import { matchSurface } from '../../navigation/surfaces'
import { phoneTabRootHasContextualList } from '../../navigation/phone-navigation'
import type { PhoneNavigationDirection } from '../../navigation/phone-navigation'
import type { PhoneNavigationStackEntry } from './phone-navigation-stack'

// The pull-to-refresh content refresh: re-fetch the mounted queries (the visible
// page's data, plus any live query the shell keeps warm) on the one app-wide
// client, without reloading the SPA. The shell, nav and route/scroll stay put —
// a full reload stays the tablet "Full refresh" button and Cmd/Ctrl-R. Reading
// the shared client directly, rather than `useQueryClient()`, keeps this
// navigation-layer component renderable without a provider (its isolation tests
// mount no data layer), and it is the very instance `QueryProvider` mounts.
const refreshVisiblePage = (): Promise<unknown> => adminQueryClient.refetchQueries({ type: 'active' })

// What a layer holds: a route's captured subtree, or a nested stage's
// container that its page fills through a portal.
export type ScreenPayload = {
  kind: 'screen'
  locationContext: ContextType<typeof UNSAFE_LocationContext>
  screen: ReactNode
}

export type StagePayload = {
  kind: 'stage'
  container: HTMLElement
}

// A screen seeded beneath a cold start's landing route: rendered from the
// route table for its own pathname, under a location of its own so the page
// reads the route it stands for, never the landed one.
export type SeededPayload = {
  kind: 'seeded'
  pathname: string
  screen: ReactNode
}

export type LayerPayload = ScreenPayload | StagePayload | SeededPayload

export type LayerTransition = {
  direction: PhoneNavigationDirection
  phase: 'preparing' | 'running'
}

// The retained stack renders every entry in a stable keyed sibling; only the
// top and bottom of the current pose or transition are visible.
export type LayerRole = 'top' | 'bottom' | 'hidden'

type PhoneNavigationLayerProps = {
  entry: PhoneNavigationStackEntry<LayerPayload>
  role: LayerRole
  transition: LayerTransition | null
}

const StageMount = ({ container }: { container: HTMLElement }) => (
  <div
    ref={(node) => {
      if (node && container.parentNode !== node) node.appendChild(container)
    }}
    style={{ display: 'contents' }}
  />
)

const seededLocationContext = (
  pathname: string,
): NonNullable<ContextType<typeof UNSAFE_LocationContext>> => ({
  location: {
    hash: '',
    key: `seed:${pathname}`,
    pathname,
    search: '',
    state: null,
    unstable_mask: undefined,
  },
  navigationType: NavigationType.Pop,
})

// A Root or Detail page scroller offers pull-to-refresh in the native
// shell (docs/navigation/overview.md §13); a nested screen, a flow, a stage and a
// seeded layer never do.
const offersRefresh = (pathname: string): boolean => {
  const type = matchSurface(pathname)?.surface.type
  return type === 'root' || type === 'detail'
}

// iOS-style pull-down-to-reveal search bar above root lists (Channels,
// Clients, Projects, Docs, Admin) — never on /search itself.
const offersPullSearch = (pathname: string): boolean =>
  matchSurface(pathname)?.surface.type === 'root' && pathname !== '/search'

// A full-height surface (the chat conversation) owns its own inner scroller, so
// its page shell must be a non-scrolling flex column it can fill rather than the
// default block scroller — otherwise its `flex-1` column collapses to content
// height and the composer floats up under the last message. Declared on the
// surface registry (`Surface.fillsViewport`), never inferred from a breakpoint.
const pageClassName = (pathname: string): string =>
  matchSurface(pathname)?.surface.fillsViewport
    ? 'phone-navigation-page phone-navigation-page--fill'
    : phoneTabRootHasContextualList(pathname)
      ? 'phone-navigation-page phone-navigation-page--contextual'
      : 'phone-navigation-page'

const RoutedScreen = ({ payload, pathname }: { payload: ScreenPayload; pathname: string }) => {
  const { t } = useTranslation(['search', 'common'])
  const scrollerRef = useRef<HTMLElement | null>(null)
  const indicatorRef = useRef<HTMLDivElement | null>(null)
  const [searchRevealed, setSearchRevealed] = useState(false)
  const canPullSearch = offersPullSearch(pathname)
  useEffect(() => {
    setSearchRevealed(false)
  }, [pathname])
  useEffect(() => {
    const scroller = scrollerRef.current
    if (!searchRevealed || !scroller) return undefined
    const onScroll = () => {
      if (scroller.scrollTop > 8) setSearchRevealed(false)
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    return () => scroller.removeEventListener('scroll', onScroll)
  }, [searchRevealed])
  const openSearch = useCallback(() => {
    setSearchRevealed(false)
    ;(window as Window & { __nessieNavigate?: (path: string) => void }).__nessieNavigate?.('/search')
  }, [])
  const setPageScroller = useCallback((node: HTMLDivElement | null) => {
    // A contextual root's sidebar owns vertical scroll and pull-to-refresh.
    // A pull inside a scrolled list must not refresh the page as though it
    // were still at the top.
    scrollerRef.current = phoneTabRootHasContextualList(pathname)
      ? node?.querySelector<HTMLElement>('[data-phone-root-scroll]') ?? null
      : node
  }, [pathname])
  usePullToRefresh({ enabled: offersRefresh(pathname), indicatorRef, onRefresh: refreshVisiblePage,
    onRevealSearch: canPullSearch ? () => setSearchRevealed(true) : undefined, scrollerRef })
  return (
    <UNSAFE_LocationContext.Provider value={payload.locationContext}>
      <div aria-hidden className="phone-navigation-refresh" data-phone-navigation-refresh ref={indicatorRef} />
      {searchRevealed ? (
        <div className="phone-pull-search-bar" data-phone-pull-search role="search">
          <button
            className="phone-pull-search-pill"
            onClick={openSearch}
            type="button"
          >
            <Search aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span className="truncate">{t('search:title')}</span>
          </button>
          <button
            className="phone-pull-search-cancel"
            onClick={() => setSearchRevealed(false)}
            type="button"
          >
            {t('common:cancel')}
          </button>
        </div>
      ) : null}
      <div
        className={pageClassName(pathname)}
        data-phone-navigation-page
        data-pull-search-open={searchRevealed ? 'true' : undefined}
        ref={setPageScroller}
      >
        {payload.screen}
      </div>
    </UNSAFE_LocationContext.Provider>
  )
}

const NavigationScreen = ({ payload, pathname }: { payload: LayerPayload; pathname: string }) => {
  if (payload.kind === 'stage') return <StageMount container={payload.container} />
  if (payload.kind === 'screen') return <RoutedScreen pathname={pathname} payload={payload} />
  return (
    <UNSAFE_LocationContext.Provider value={seededLocationContext(payload.pathname)}>
      <div className={pageClassName(payload.pathname)} data-phone-navigation-page>
        {payload.screen}
      </div>
    </UNSAFE_LocationContext.Provider>
  )
}

const layerName = (role: LayerRole, transition: LayerTransition | null): string => {
  if (role === 'top') {
    return transition ? (transition.direction === 'forward' ? 'incoming' : 'outgoing') : 'current'
  }
  if (role === 'bottom') {
    return transition ? (transition.direction === 'forward' ? 'outgoing' : 'incoming') : 'underlay'
  }
  return 'retained'
}

export const PhoneNavigationLayer = ({
  entry,
  role,
  transition,
}: PhoneNavigationLayerProps) => {
  const hidden = role === 'hidden'
  // Overlays opened from this screen follow it: covered while it is.
  const screenRef = useRef<HTMLDivElement | null>(null)
  const screenElement = useCallback(() => screenRef.current, [])
  const inertLayer = role === 'bottom' || Boolean(transition && role === 'top')
  const classes = ['phone-navigation-screen']
  if (role === 'top') {
    if (transition) {
      classes.push(
        transition.direction === 'forward'
          ? transition.phase === 'preparing'
            ? 'phone-navigation-screen--forward-ready'
            : 'phone-navigation-screen--forward-in'
          : 'phone-navigation-screen--back-out',
      )
    } else {
      classes.push('phone-navigation-screen--current')
    }
  } else if (role === 'bottom') {
    if (transition) {
      classes.push(
        transition.direction === 'forward'
          ? transition.phase === 'preparing'
            ? 'phone-navigation-screen--forward-source-ready'
            : 'phone-navigation-screen--forward-out'
          : 'phone-navigation-screen--back-in',
      )
    } else {
      classes.push('phone-navigation-screen--underlay')
    }
  }

  return (
    <div
      aria-hidden={inertLayer || hidden ? true : undefined}
      className={classes.join(' ')}
      data-phone-navigation-layer={layerName(role, transition)}
      data-phone-navigation-pathname={entry.pathname}
      data-phone-navigation-route={entry.key}
      hidden={hidden || undefined}
      inert={inertLayer || undefined}
      ref={screenRef}
    >
      <OverlayLayerProvider element={screenElement}>
        <ScreenBarLayerProvider layerKey={entry.layerKey}>
          <NavigationScreen pathname={entry.pathname} payload={entry.payload} />
        </ScreenBarLayerProvider>
      </OverlayLayerProvider>
      <div
        aria-hidden
        className="phone-navigation-dim"
        data-phone-navigation-dim
      />
    </div>
  )
}
