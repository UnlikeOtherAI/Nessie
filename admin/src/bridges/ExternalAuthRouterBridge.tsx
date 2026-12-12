import { useOpenRoute } from '../navigation/useOpenRoute'
import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { hasWebExternalAuthCallback, WEB_EXTERNAL_AUTH_LANDING_PATH } from '../lib/external-auth-callback'
import { useExternalAuthNavigation } from '../providers/external-auth-navigation'

/**
 * Router-rooted half of the external-auth callback bridge: supplies the in-app
 * navigator to the always-mounted provider, which lives above the router, then
 * drains any callback the native shell queued before the app was ready — at
 * this point a cold-start completion can navigate in-app.
 */
export const ExternalAuthRouterBridge = () => {
  const navigate = useOpenRoute()
  const location = useLocation()
  const externalAuth = useExternalAuthNavigation()

  useEffect(() => {
    if (!externalAuth) return undefined
    const unregister = externalAuth.registerNavigate((path, state) => {
      void navigate(path, { replace: true, state })
    })
    return unregister
  }, [externalAuth, navigate])

  useEffect(() => {
    // The provider returns to /login, which completes the callback in place.
    if (!externalAuth || location.pathname !== WEB_EXTERNAL_AUTH_LANDING_PATH
      || !hasWebExternalAuthCallback(location.search)) return
    externalAuth.handleWebLocation(window.location.href, window.location.origin)
  }, [externalAuth, location.pathname, location.search])

  return null
}
