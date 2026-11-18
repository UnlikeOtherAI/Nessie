import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { RedirectRoute } from './RedirectRoute'
import { matchSurface } from './surfaces'
import { useSectionFeatures } from '../providers/useSectionFeatures'

/**
 * Gate the whole section, including contextual phone roots and retained pages.
 * The team's interface decides the section list: a work route opened in a
 * family lands on the family screen it names (`familyAddressOf`: a
 * conversation opens in Chat, a connection alert on Me) or else on family
 * Home, and a family route opened in a work team lands on the work home
 * (`useSectionFeatures().landingFor`).
 */
export const SectionFeatureGate = ({ children }: { children: ReactNode }) => {
  const { pathname, search } = useLocation()
  const { answer, landingFor } = useSectionFeatures()
  // React Router accepts case-insensitive and percent-encoded static segments.
  // Classify the same address before any of its pages can mount.
  let routePath = pathname
  try { routePath = decodeURI(pathname) } catch { /* Malformed escapes cannot name a registered route. */ }
  // A section the deployment switched off is not redirected: its own pages
  // answer the shared not-found page (pages/TablesPage.tsx), inside the shell.
  return answer(matchSurface(routePath.toLowerCase())?.surface.section) !== 'redirect'
    ? <>{children}</> : <RedirectRoute to={landingFor({ pathname, search })} />
}
