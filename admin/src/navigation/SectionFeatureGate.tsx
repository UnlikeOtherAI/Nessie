import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { RedirectRoute } from './RedirectRoute'
import { matchSurface } from './surfaces'
import { useSectionFeatures } from '../providers/useSectionFeatures'

/** Gate the whole section, including contextual phone roots and retained pages. */
export const SectionFeatureGate = ({ children }: { children: ReactNode }) => {
  const { pathname } = useLocation()
  const { enabled } = useSectionFeatures()
  // React Router accepts case-insensitive and percent-encoded static segments.
  // Classify the same address before any of its pages can mount.
  let routePath = pathname
  try { routePath = decodeURI(pathname) } catch { /* Malformed escapes cannot name a registered route. */ }
  return enabled(matchSurface(routePath.toLowerCase())?.surface.section)
    ? <>{children}</> : <RedirectRoute to="/channels" />
}
