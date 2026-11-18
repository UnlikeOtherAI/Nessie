import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { RedirectRoute } from './RedirectRoute'
import { matchSurface } from './surfaces'
import { useSectionFeatures } from '../providers/useSectionFeatures'

/** Gate the whole section, including contextual phone roots and retained pages. */
export const SectionFeatureGate = ({ children }: { children: ReactNode }) => {
  const { pathname } = useLocation()
  const { answer } = useSectionFeatures()
  // React Router accepts case-insensitive and percent-encoded static segments.
  // Classify the same address before any of its pages can mount.
  let routePath = pathname
  try { routePath = decodeURI(pathname) } catch { /* Malformed escapes cannot name a registered route. */ }
  // A section the deployment switched off is not redirected: its own pages
  // answer the shared not-found page (pages/TablesPage.tsx), inside the shell.
  return answer(matchSurface(routePath.toLowerCase())?.surface.section) !== 'redirect'
    ? <>{children}</> : <RedirectRoute to="/channels" />
}
