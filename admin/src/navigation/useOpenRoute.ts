import { useLayoutEffect, useMemo, useRef } from 'react'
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
  return navigation?.open ?? boundary
}
