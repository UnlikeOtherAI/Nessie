import type { Prisma } from '@prisma/client'
import { isAdminRole } from '@nessie/schemas'

/** Query facts derived by an actual current reader admission, never from stored alert metadata. */
export type UserAlertReaderAuthority = {
  organizationId: string
  userId: string
  teamId: string
  organizationRole: string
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
    ? { organization: { is: { externalOrgId: { not: null } } } }
    : { id: { in: [] } }
  return {
    organization: { is: { externalOrgId: null } },
    user: { uoaSub: null, organizationMembers: { some: {
      deactivatedAt: null, organizationId: input.organizationId,
    } } },
  }
}

export const alertAdministratorWhere = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput =>
  input.currentAuthority ? isAdminRole(input.currentAuthority.organizationRole) ? {} : { id: { in: [] } }
    : { user: { organizationMembers: { some: {
      deactivatedAt: null, organizationId: input.organizationId, role: { in: ['owner', 'admin'] },
    } } } }
