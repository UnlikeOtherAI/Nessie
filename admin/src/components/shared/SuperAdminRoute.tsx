import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useIsSuperAdmin } from '../../facades/auth/hooks'
import { useAdminContentFrame } from './AdminContentFrame'
import { PageBody } from './PageBody'
import { ScreenHeader } from './ScreenHeader'
import { SuperAdminGate } from './SuperAdminGate'

/** Refuse before mounting a protected page or any of its data hooks. */
export const SuperAdminRoute = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation('shell')
  const { key, pathname } = useLocation()
  const adminFrame = useAdminContentFrame()
  const allowed = useIsSuperAdmin()
  if (allowed) return children
  // Cold deep links seed ancestor routes beneath the landed screen in
  // `PhoneNavigationViewport`. Suppressing the refusal on an inert seeded
  // underlay avoids rendering a duplicate access-denied panel in the DOM.
  if (key.startsWith('seed:')) return null
  const titleKey = adminFrame.itemTitleKey(pathname) ?? 'adminNav.adminNavigation.items.superUsers'
  return <section className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t(titleKey)} />
    <PageBody><SuperAdminGate /></PageBody>
  </section>
}
