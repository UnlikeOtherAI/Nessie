import { isTriggerDetailAddress } from '../../facades/alerts/trigger-url'
import { isOrganizationAdminSession } from '../../facades/auth/hooks'
import { useTeamSectionPolicy } from '../../facades/users/section-access'
import { useTranslation } from 'react-i18next'
import { Notice } from '../../components/primitives/Notice'
import { useAuthSession } from '../../providers/auth-session-context'
import type { ReactNode } from 'react'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useLocation } from 'react-router-dom'
import { RedirectRoute } from '../../navigation/RedirectRoute'
import { matchSurface } from '../../navigation/surfaces'
import { useSectionFeatures } from '../../providers/useSectionFeatures'
import { isSettingsPathVisible } from './settings-nav-items'

function PeopleManagementAccess({ teamId, denied, children }: {
  teamId: string; denied: ReactNode; children: ReactNode
}) {
  const { policy } = useTeamSectionPolicy(teamId)
  if (policy.isPending) return null
  return policy.isSuccess ? <>{children}</> : <>{denied}</>
}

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
  const { t: shell } = useTranslation('shell')
  const { pathname, search } = useLocation()
  const { enabled, landingFor } = useSectionFeatures()
  // React Router accepts case-insensitive and percent-encoded static segments.
  // Classify the same address before any of its pages can mount.
  let routePath = pathname
  try { routePath = decodeURI(pathname) } catch { /* Malformed escapes cannot name a registered route. */ }
  const path = routePath.toLowerCase().replace(/\/$/, '')
  const matched = matchSurface(path)
  const surface = matched?.surface
  if (me?.context.teamInterface !== 'family' && surface?.root === '/settings') {
    // A saved or shared address of a page this person's own list does not offer.
    return isSettingsPathVisible(path, { billingAvailable: true, guest: me?.context.standing === 'guest' })
      ? <>{children}</> : <RedirectRoute to="/settings/profile" />
  }
  if (me?.context.teamInterface !== 'family' && me?.context.allowedSections && surface
    && !surface.section.startsWith('family-') && !enabled(surface.section)) {
    // Only a reader may enter from Channels. The page opens through the API's own DM rule.
    if (surface.section === 'admin' && !isOrganizationAdminSession(me)
      && isTriggerDetailAddress(path, matched?.match[1])) return <>{children}</>
    const denied = <main className="mx-auto grid max-w-lg gap-3 p-4">
      <Notice tone="danger">{t('sectionAccess.denied')}</Notice>
      <button type="button" className="admin-button admin-button-secondary" onClick={() => void open('/channels')}>
        {shell('navigation.channels')}
      </button>
    </main>
    if (path === '/admin/people' && me.context.teamId) {
      return <PeopleManagementAccess teamId={me.context.teamId} denied={denied}>{children}</PeopleManagementAccess>
    }
    return denied
  }
  return enabled(surface?.section)
    ? <>{children}</> : <RedirectRoute to={landingFor({ pathname, search })} />
}
