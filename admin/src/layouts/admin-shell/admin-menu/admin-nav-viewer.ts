import type { MeResponse } from '@nessie/schemas'
import type { AdminNavViewer } from '../admin-nav-items'

/** What the Admin menu has to ask the server about this person. */
export type AdminNavFacts = Pick<AdminNavViewer, 'canManageOrganization'>
  & Required<Pick<AdminNavViewer, 'billingAvailable' | 'canManageBilling' | 'canReadTeamUsage' | 'canSeeTeamDanger'>>

/** The rest is in the person's own record. */
export const adminNavViewer = (me: MeResponse | null | undefined, facts: AdminNavFacts): AdminNavViewer => ({
  ...facts,
  isAdmin: me?.user.roleIds.includes('admin') ?? false,
  isOwner: me?.user.roleIds.includes('owner') ?? false,
  isSuperAdmin: me?.user.superAdmin ?? false,
  isSafeguardingReviewer: me?.user.superAdmin === true && me.user.safeguardingReviewer === true,
  isUoaSession: me?.auth.providerType === 'uoa',
})
