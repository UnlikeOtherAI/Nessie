import type { Prisma } from '@prisma/client'
import { isAdminRole } from '@nessie/schemas'

/** Query facts derived by an actual current reader admission, never from stored alert metadata. */
export type UserAlertReaderAuthority = {
  organizationId: string
  userId: string
  teamId: string
  organizationRole: string
  /** A fresh UOA billing capability for this same reader, never a local role. */
  billingManager?: boolean
  /** Hash of the exact current UOA organisation/mode/epoch/revision. */
  billingScopeKey?: string
}
export type UserAlertVisibilityInput = {
  organizationId: string
  userId: string
  teamId?: string
  currentAuthority?: UserAlertReaderAuthority
}

export const alertReaderWhere = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput => {
  const current = input.currentAuthority
  if (current) return current.organizationId === input.organizationId && current.userId === input.userId
    && current.teamId === input.teamId
    ? { organization: { is: { id: input.organizationId, externalOrgId: { not: null } } } }
    : { id: { in: [] } }
  // The row's organisation and recipient are already these; naming them here
  // keeps each subquery to one organisation and one person.
  return {
    organization: { is: { id: input.organizationId, externalOrgId: null } },
    user: { id: input.userId, uoaSub: null, organizationMembers: { some: {
      deactivatedAt: null, organizationId: input.organizationId,
    } } },
  }
}

export const alertAdministratorWhere = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput =>
  input.currentAuthority ? isAdminRole(input.currentAuthority.organizationRole) ? {} : { id: { in: [] } }
    : { user: { id: input.userId, organizationMembers: { some: {
      deactivatedAt: null, organizationId: input.organizationId, role: { in: ['owner', 'admin'] },
    } } } }
