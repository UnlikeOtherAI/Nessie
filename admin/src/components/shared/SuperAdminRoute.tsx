import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useIsSuperAdmin } from '../../facades/auth/hooks'
import { PageBody } from './PageBody'
import { ScreenHeader } from './ScreenHeader'
import { SuperAdminGate } from './SuperAdminGate'

/** Refuse before mounting a protected page or any of its data hooks. */
export const SuperAdminRoute = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation('shell')
  const allowed = useIsSuperAdmin()
  if (allowed) return children
  return <section className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('adminNav.adminNavigation.items.superUsers')} />
    <PageBody><SuperAdminGate /></PageBody>
  </section>
}
