import { useLayoutEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Router, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom'
import { LocalBackProvider, useLocalBackRegistry } from '../../../../navigation/LocalBackContext'
import { PhoneNavigationContext, type PhoneNavigationApi } from '../../../../navigation/PhoneNavigationContext'
import type { BackAction } from '../../../../navigation/back'
import { deferredRedirect, useTrackLocationKey } from '../../../../navigation/redirect'
import { createRouteOpener } from '../../../../navigation/route-action'
import type { AdminHostEntry, AdminHostServices } from './contract'
import { createHostHistory } from './host-history'
import { useLatest } from './useLatest'

/** The router of the hosted controllers, whose location follows the native stack. */
export function HostRouter({ entry, services, children }: {
  entry: AdminHostEntry; services: AdminHostServices; children: ReactNode
}) {
  const latest = useLatest(services)
  const [history] = useState(() => createHostHistory(entry, latest))
  useLayoutEffect(() => history.arrive(entry), [history, entry])
  const location = useSyncExternalStore(history.subscribe, history.snapshot)
  return (
    <Router location={location} navigator={history.navigator}>
      <LocalBackProvider>
        <HostNavigation services={services}>{children}</HostNavigation>
      </LocalBackProvider>
    </Router>
  )
}

/** The phone navigation API with the native stack behind it instead of the web ledger. */
function HostNavigation({ services, children }: { services: AdminHostServices; children: ReactNode }) {
  useTrackLocationKey()
  const registry = useLocalBackRegistry()
  const read = useLatest({ location: useLocation(), navigate: useNavigate() as NavigateFunction, services })
  const value = useMemo<PhoneNavigationApi>(() => {
    const open = createRouteOpener(read)
    const routeBack = () => read().services.back()
    const owned = (snapshot = registry?.getSnapshot()): BackAction => {
      const owner = snapshot?.active
      return owner
        ? { kind: 'owner', id: owner.id, label: owner.label, perform: owner.onBack, swipeable: owner.swipeable ?? true }
        : { kind: 'route', label: '', mode: 'pop', to: read().location.pathname, swipeable: true }
    }
    const perform = (action: BackAction) => action.kind === 'owner' ? action.perform() : routeBack()
    const menu = (address: string) => { void read().navigate(address, { replace: true }) }
    return {
      open,
      performBack: () => perform(owned()),
      performBackExcludingOwner: id => perform(owned(registry?.getSnapshotExcluding(id))),
      performRouteBack: routeBack,
      performBackAction: perform,
      resolveBackAction: () => owned(),
      hasBack: () => true,
      // The stack knows whether something is underneath, and opens the parent when nothing is.
      back: ({ returnTo, returnToState }) => {
        if (returnTo) void read().navigate(returnTo, { replace: true, state: returnToState })
        else routeBack()
      },
      redirect: (to, options) => {
        const { location, navigate } = read()
        deferredRedirect(navigate, location.key, () => read().location.key, to, options)
      },
      openFromMenu: (to, state) => { void open(to, { state }) },
      history: { canBack: true, canForward: false, goBack: () => perform(owned()), goForward: () => undefined },
      sectionTarget: (_section, root) => root,
      pressActiveTab: () => menu('/admin'),
      selectTab: menu,
    }
  }, [read, registry])
  return <PhoneNavigationContext.Provider value={value}>{children}</PhoneNavigationContext.Provider>
}
