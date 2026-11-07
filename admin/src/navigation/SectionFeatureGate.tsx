import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { RedirectRoute } from './RedirectRoute'
import { matchSurface } from './surfaces'
import { useSectionFeatures } from './useSectionFeatures'

/** Gate the whole section, including contextual phone roots and retained pages. */
export const SectionFeatureGate = ({ children }: { children: ReactNode }) => {
  const { pathname } = useLocation()
  const { enabled } = useSectionFeatures()
  return enabled(matchSurface(pathname)?.surface.section)
    ? <>{children}</> : <RedirectRoute to="/channels" />
}
