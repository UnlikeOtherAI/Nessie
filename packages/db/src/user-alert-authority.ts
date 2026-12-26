import type { Prisma, UserAlertKind } from '@prisma/client'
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
  /** When the caller already knows which alert kinds exist for this recipient,
   *  prune the visibility/team OR predicates to only those kinds so Postgres
   *  does not plan joins across ~30 unrelated tables on every bell read. */
  onlyKinds?: readonly UserAlertKind[]
  /** Live-checked in the current request (`false` elides nested `guest_setups` subqueries). */
  viewerIsGuest?: boolean
}

/** Narrow a list of kind-tagged alert visibility arms to the kinds present for this recipient. */
export const filterAlertArmsByKinds = (
  arms: readonly Prisma.UserAlertWhereInput[],
  onlyKinds?: readonly UserAlertKind[],
): Prisma.UserAlertWhereInput => {
  if (onlyKinds === undefined) return { OR: [...arms] }
  if (onlyKinds.length === 0) return { id: { in: [] } }
  const allowed = new Set<string>(onlyKinds)
  const filtered = arms.filter((arm) => {
    const kind = arm.kind
    if (typeof kind === 'string') return allowed.has(kind)
    if (kind && typeof kind === 'object' && 'in' in kind && Array.isArray(kind.in)) {
      return kind.in.some((entry) => allowed.has(String(entry)))
    }
    return true
  })
  if (filtered.length === 0) return { id: { in: [] } }
  return { OR: filtered }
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
