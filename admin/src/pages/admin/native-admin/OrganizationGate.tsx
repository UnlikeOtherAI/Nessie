import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import type { AdminPublisher } from '../../../lib/native-admin-presentation'
import { AdminContent, useAdminList } from './AdminContent'

/** Do not mount the protected controller until the organisation explicitly allows access. */
export function OrganizationGate({ publish, title, children }: AdminPublisher & {
  title: string; children: ReactNode
}) {
  const { t } = useTranslation('settings')
  const organization = useCurrentOrganization()
  const { state } = useAdminList()
  const pending = state(organization, t('organization.accessLoadFailed'))
  const status = organization.data?.administration.status
  if (!pending && status === 'allowed') return children
  return <AdminContent title={title} publish={publish} items={pending ?? [{
    kind: 'empty', id: 'access', label: t(status === 'unavailable'
      ? 'organization.accessCheckFailed' : 'organization.adminOnlyPage'),
  }]} />
}
