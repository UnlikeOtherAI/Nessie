import { useEffect, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useViewport } from '../hooks/useViewport'
import {
  adminMixpanel,
  classifyAdminPathname,
  mapViewportBandToBucket,
  trackAdminEvent,
  trackAdminOperation,
} from '../lib/mixpanel-analytics'
import { attachProductOperationObserver } from '../lib/product-usage'
import { isSharedDocumentLocation } from '../lib/shared-document-location'

/**
 * Emits anonymous, allowlisted Mixpanel product usage events when explicitly enabled at build time.
 * Default and self-hosted builds perform zero tracking and make zero outbound Mixpanel requests.
 */
export const MixpanelAnalyticsProvider = ({ children }: { children: ReactNode }) => {
  const { pathname } = useLocation()
  const { band } = useViewport()
  const configured = adminMixpanel.isConfigured()

  useEffect(() => {
    if (!configured) return undefined
    attachProductOperationObserver(trackAdminOperation)
    return () => attachProductOperationObserver(null)
  }, [configured])

  useEffect(() => {
    if (!configured || isSharedDocumentLocation(pathname)) return
    const classified = classifyAdminPathname(pathname)
    trackAdminEvent(
      'app.page_viewed',
      { page: classified.page, section: classified.section },
      { viewport_bucket: mapViewportBandToBucket(band) },
    )
  }, [band, configured, pathname])

  return <>{children}</>
}
