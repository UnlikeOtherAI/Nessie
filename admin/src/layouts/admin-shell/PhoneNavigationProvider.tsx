import { PhoneNavigationContext, type PhoneNavigationApi } from '../../navigation/PhoneNavigationContext'
import { createRouteOpener } from '../../navigation/route-action'
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  createPhoneHistoryLedger,
  previousPhoneHistoryPathname,
  recordPhoneHistory,
  resolvePhoneTabPress,
  resolvePhoneTabSelect,
  type PhoneHistoryLedger,
  type PhoneTabAction,
} from '../../navigation/phone-navigation-ledger'
import { getPhoneTabRootPath } from '../../navigation/phone-navigation'
import { NativePhoneNavigationBridge } from './NativePhoneNavigationBridge'
import { isNativeAdminRoute, isNativeFinanceRoute } from '../../lib/native-shell'
import { isNativeClientsRoute } from '../../navigation/native-clients-routes'
import { useLocalBackRegistry, useLocalBackSnapshot } from '../../navigation/LocalBackContext'
import { useNativeLargePhoneLandscapeApp } from '../../navigation/mobile-shell'
import { resolveBack, type BackAction } from '../../navigation/back'
import { menuRootState, menuSelectionHistory, readMenuReturnTo } from '../../navigation/menu-return'
import { ANNOUNCER_ATTRIBUTE } from '../../navigation/settle'
import { routeBackLabelKey } from '../../navigation/route-back-labels'
import { isStackTransitioning, whenStackSettled } from '../../navigation/transition-state'
import { canGoBack, canGoForward, resolveSectionTarget } from '../../navigation/history'
import {
  deferredRedirect,
  useTrackLocationKey,
  type RedirectOptions,
  type RedirectTarget,
} from '../../navigation/redirect'

const fullPath = (location: { pathname: string; search: string; hash: string }): string =>
  `${location.pathname}${location.search}${location.hash}`

// The navigation controller. Exactly one wraps the authenticated shell, so
// its ledger survives every route change. The Back doorway, the edge swipe,
// Android hardware Back, the web tab bar, the desktop top bar, the iPad
// toolbar and the rail all consume this one context — a second hook-local
// ledger or counter would let the surfaces disagree.
export const PhoneNavigationProvider = ({ children }: { children: ReactNode }) => {
  const navigate = useNavigate()
  const location = useLocation()
  const navigationType = useNavigationType()
  const localBack = useLocalBackSnapshot()
  const backRegistry = useLocalBackRegistry()
  const nativeLargePhoneLandscape = useNativeLargePhoneLandscapeApp()
  const { t } = useTranslation('shell')
  useTrackLocationKey()

  const ledgerRef = useRef<PhoneHistoryLedger | null>(null)
  if (ledgerRef.current === null) {
    ledgerRef.current = createPhoneHistoryLedger(location.key, fullPath(location))
  }
  // A render-time mirror of the ledger so history reads (Back/Forward
  // enablement, section targets) re-render with it; the ref stays the source
  // for actions dispatched from events.
  const [ledger, setLedger] = useState<PhoneHistoryLedger>(ledgerRef.current)

  // Record in a layout effect (never mutate refs during render): every
  // navigation folds its location into the ledger before paint, so an action
  // dispatched from an event after commit always reads the current location.
  // The reducer is idempotent, so a StrictMode double-effect records nothing
  // twice, and `location`/`navigationType` are the reducer's only inputs — a
  // commit that changes neither has nothing to record.
  useLayoutEffect(() => {
    const next = recordPhoneHistory(
      ledgerRef.current ?? createPhoneHistoryLedger(location.key, fullPath(location)),
      navigationType,
      location.key,
      fullPath(location),
    )
    if (next !== ledgerRef.current) {
      ledgerRef.current = next
      setLedger(next)
    }
  }, [location, navigationType])

  const stateRef = useRef({ localBack, location, navigate })
  const tabPressSequence = useRef(0)
  useLayoutEffect(() => () => {
    // A queued tap cannot navigate after this account/team's provider leaves.
    tabPressSequence.current += 1
  }, [])
  useLayoutEffect(() => {
    stateRef.current = { localBack, location, navigate }
  }, [localBack, location, navigate])

  const open = useMemo(() => createRouteOpener(() => stateRef.current), [])

  const redirect = useMemo(
    () => (to: RedirectTarget, options?: RedirectOptions) => {
      const { location: current, navigate: nav } = stateRef.current
      deferredRedirect(nav, current.key, () => stateRef.current.location.key, to, options)
    },
    [],
  )

  // Clients restores its own Back path when the sidebar closes. Native Finance
  // and Admin keep the same full-width detail. Hosted details return to their menu.
  const wasNativeLargePhoneLandscape = useRef(nativeLargePhoneLandscape)
  useLayoutEffect(() => {
    const returnedToPortrait = wasNativeLargePhoneLandscape.current && !nativeLargePhoneLandscape
    wasNativeLargePhoneLandscape.current = nativeLargePhoneLandscape
    if (!returnedToPortrait || isNativeClientsRoute(location.pathname)) return
    if (isNativeFinanceRoute(location.pathname + location.search)) return
    if (isNativeAdminRoute(fullPath(location))) return

    const menuPath = getPhoneTabRootPath(location.pathname)
    if (location.pathname !== menuPath) redirect(menuPath)
  }, [location, nativeLargePhoneLandscape, redirect])

  const value = useMemo<PhoneNavigationApi>(() => {
    const currentLedger = (): PhoneHistoryLedger => ledgerRef.current ?? ledger
    const apply = (tabAction: PhoneTabAction): void => {
      const { navigate: nav } = stateRef.current
      if (tabAction.type === 'pop') {
        void nav(-1)
      } else if (tabAction.type === 'replace') {
        void nav(tabAction.root, { replace: true })
      } else if (tabAction.type === 'push') {
        void nav(tabAction.root)
      }
    }
    const resolveBackAction = (pathname?: string): BackAction | null => {
      const current = stateRef.current.location.pathname
      const target = pathname ?? current
      const action = resolveBack({
        pathname: target,
        // `localBack` is this render's snapshot. Reading it through stateRef
        // here lagged one layout effect behind: the doorway re-rendered for a
        // new stage while the ref still named the column underneath it, then
        // received no second render to correct the label.
        owners: localBack,
        ledger: target === current ? currentLedger() : null,
        state: target === current ? stateRef.current.location.state : null,
      })
      if (action?.kind === 'route') {
        const translationKey = routeBackLabelKey(action.label)
        if (translationKey) return { ...action, label: t(translationKey) }
      }
      return action
    }
    const performBackAction = (action: BackAction): void => {
      const { navigate: nav, location: current } = stateRef.current
      if (action.kind === 'owner') {
        action.perform()
      } else if (action.mode === 'pop') {
        void nav(-1)
      } else {
        const menu = readMenuReturnTo(current.pathname, current.state)
        void nav(action.to, { replace: true, state: action.to === menu ? menuRootState() : undefined })
      }
    }
    return {
      open,
      performBack: () => {
        const action = resolveBackAction()
        if (action) performBackAction(action)
      },
      performBackExcludingOwner: (id) => {
        const action = resolveBack({
          ledger: currentLedger(),
          owners: backRegistry?.getSnapshotExcluding(id) ?? null,
          pathname: stateRef.current.location.pathname,
          state: stateRef.current.location.state,
        })
        if (action) performBackAction(action)
      },
      performRouteBack: () => {
        const action = resolveBack({
          ledger: currentLedger(),
          owners: null,
          pathname: stateRef.current.location.pathname,
          state: stateRef.current.location.state,
        })
        if (action) performBackAction(action)
      },
      performBackAction,
      resolveBackAction,
      hasBack: () => resolveBackAction() !== null,
      back: ({ returnTo, returnToState, fallback }) => {
        const { navigate: nav } = stateRef.current
        if (returnTo) {
          void nav(returnTo, { replace: true, state: returnToState })
        } else if (canGoBack(currentLedger())) {
          void nav(-1)
        } else {
          void nav(fallback, { replace: true })
        }
      },
      redirect,
      openFromMenu: (to, state) => {
        // One admitted action owns both history writes, including transition
        // waiting and cancellation against ordinary route selections.
        void open(to, { state }, () => {
          const { location: current, navigate: nav } = stateRef.current
          const root = getPhoneTabRootPath(to)
          const plan = menuSelectionHistory(
            current.pathname,
            previousPhoneHistoryPathname(currentLedger()),
            root,
            current.state,
          )
          if (plan === 'replace-root-then-push') {
            void nav(root, { replace: true, state: menuRootState(), flushSync: true })
          }
          void nav(to, { replace: plan === 'replace', state, flushSync: true })
        })
      },
      history: {
        canBack: canGoBack(ledger) || readMenuReturnTo(location.pathname, location.state) !== null,
        canForward: canGoForward(ledger),
        goBack: () => {
          const owner = localBack?.active ?? null
          if (owner) {
            owner.onBack()
            return
          }
          if (readMenuReturnTo(stateRef.current.location.pathname, stateRef.current.location.state)) {
            const action = resolveBackAction()
            if (action) performBackAction(action)
            return
          }
          if (canGoBack(currentLedger())) void stateRef.current.navigate(-1)
        },
        goForward: () => {
          if (canGoForward(currentLedger())) void stateRef.current.navigate(1)
        },
      },
      sectionTarget: (section, root) => resolveSectionTarget(ledger, section, root),
      pressActiveTab: () => apply(resolvePhoneTabPress(currentLedger())),
      selectTab: (tabRoot) => {
        const press = ++tabPressSequence.current
        const select = () => {
          if (press !== tabPressSequence.current) return
          apply(resolvePhoneTabSelect(currentLedger(), tabRoot))
        }
        // Browser Back is asynchronous even after the swipe's animation has
        // finished. A push before its popstate would become the entry that
        // Back removes. Preserve the latest tap, then read the settled ledger.
        if (isStackTransitioning()) void whenStackSettled().then(select)
        else select()
      },
    }
  }, [backRegistry, ledger, localBack, location.pathname, location.state, open, redirect, t])

  return (
    <PhoneNavigationContext.Provider value={value}>
      {children}
      <NativePhoneNavigationBridge />
      {/* The one polite live region: the settled screen's heading, debounced
          (docs/navigation/overview.md §12). Overlays announce through their own
          dialog semantics instead. */}
      <div aria-live="polite" className="sr-only" role="status" {...{ [ANNOUNCER_ATTRIBUTE]: '' }} />
    </PhoneNavigationContext.Provider>
  )
}
