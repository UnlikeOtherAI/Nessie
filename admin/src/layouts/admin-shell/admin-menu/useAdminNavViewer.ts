import { useMemo } from 'react'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { useCurrentOrganization } from '../../../facades/organization/hooks'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import type { AdminNavViewer } from '../admin-nav-items'

/** The one entitlement snapshot shared by the Admin menu and its page doorways. */
export const useAdminNavViewer = (): AdminNavViewer => {
  const { me } = useAuthSession()
  const organization = useCurrentOrganization()
  const billing = useUoaBillingCapability()
  return useMemo(() => ({
    billingAvailable: billing.isSuccess,
    canManageBilling: billing.data?.canManageBilling === true,
    isAdmin: me?.user.roleIds.includes('admin') ?? false,
    isOwner: me?.user.roleIds.includes('owner') ?? false,
    isSuperAdmin: me?.user.superAdmin ?? false,
    canManageOrganization: organization.data?.administration.status === 'allowed',
    isUoaSession: me?.auth.providerType === 'uoa',
  }), [billing.data?.canManageBilling, billing.isSuccess, me, organization.data?.administration.status])
}
