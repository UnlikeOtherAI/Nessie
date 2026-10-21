import { useCallback, useLayoutEffect, useMemo, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { usePhoneNavigation } from './PhoneNavigationContext'
import { createRouteOpener, type RouteOpener } from './route-action'

/** The unauthenticated router boundary shares dispatch policy without a shell ledger. */
export const useOpenRoute = (): RouteOpener => {
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const navigate = useNavigate()
  const state = useRef({ location, navigate })
  useLayoutEffect(() => { state.current = { location, navigate } }, [location, navigate])
  const boundary = useMemo(() => createRouteOpener(() => state.current), [])
  const dispatch = navigation?.open ?? boundary
  // React Router resolves route-relative addresses in the caller's match context.
  // The controller owns sequencing/lifetime; this adapter retains that caller binding.
  return useCallback((to, options) => dispatch(to, options, state.current.navigate), [dispatch])
}
