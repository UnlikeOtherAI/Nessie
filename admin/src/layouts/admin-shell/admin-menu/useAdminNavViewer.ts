import { useMemo } from 'react'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import type { AdminNavViewer } from '../admin-nav-items'
import { useTeamArchiveAccess } from '../../../facades/auth/team-archive'
import { adminNavViewer } from './admin-nav-viewer'

/** The one entitlement snapshot shared by the Admin menu and its page doorways. */
export const useAdminNavViewer = (): AdminNavViewer => {
  const { me } = useAuthSession()
  const organization = useCurrentOrganization()
  const billing = useUoaBillingCapability()
  const archiveAccess = useTeamArchiveAccess()
  return useMemo(() => adminNavViewer(me, {
    billingAvailable: billing.isSuccess,
    canManageBilling: billing.data?.canManageBilling === true,
    canReadTeamUsage: billing.data?.canReadTeamUsage === true,
    canSeeTeamDanger: archiveAccess.isSuccess && archiveAccess.data?.visible === true,
    canManageOrganization: organization.data?.administration.status === 'allowed',
  }), [archiveAccess.isSuccess, archiveAccess.data?.visible, billing.data?.canManageBilling,
    billing.data?.canReadTeamUsage, billing.isSuccess, me, organization.data?.administration.status])
}
