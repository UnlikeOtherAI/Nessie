import { useTranslation } from 'react-i18next'
import { Notice } from '../components/primitives/Notice'
import { useAuthSession } from '../providers/auth-session-context'
import type { ReactNode } from 'react'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { useLocation } from 'react-router-dom'
import { RedirectRoute } from '../navigation/RedirectRoute'
import { matchSurface } from '../navigation/surfaces'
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
  const open = useOpenRoute()
  const { me } = useAuthSession()
  const { t } = useTranslation('settings')
  const { t: tCommon } = useTranslation('common')
  const { pathname, search } = useLocation()
  const { enabled, landingFor } = useSectionFeatures()
  // React Router accepts case-insensitive and percent-encoded static segments.
  // Classify the same address before any of its pages can mount.
  let routePath = pathname
  try { routePath = decodeURI(pathname) } catch { /* Malformed escapes cannot name a registered route. */ }
  const path = routePath.toLowerCase().replace(/\/$/, '')
  const surface = matchSurface(path)?.surface
  if (me?.context.teamInterface !== 'family' && surface?.section === 'admin'
    && (surface.root === '/settings' || path === '/admin/people')) return <>{children}</>
  if (me?.context.teamInterface !== 'family' && me?.context.allowedSections && surface && !surface.section.startsWith('family-') && !enabled(surface.section)) {
    return <main className="mx-auto grid max-w-lg gap-3 p-4"><Notice tone="danger">{t('sectionAccess.denied')}</Notice>
      <button type="button" className="admin-button admin-button-secondary" onClick={() => void open('/channels')}>
        {tCommon('screenRoots.channels')}
      </button>
    </main>
  }
  return enabled(surface?.section)
    ? <>{children}</> : <RedirectRoute to={landingFor({ pathname, search })} />
}
