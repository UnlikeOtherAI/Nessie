import { Prisma, type MemberRole, type PrismaClient } from '@prisma/client'
import { isAdminRole } from '@nessie/schemas'
import {
  endStandingPoliciesForAuthorInTransaction,
  projectOrganizationWideMemberships,
} from '@nessie/team-admin'
import { writeAuditEntryInTransaction } from '@nessie/db'

import { revokeUserRefreshFamilies } from './refresh-session-management.js'
import { AUTH_LOCK_TRANSACTION_OPTIONS, lockUserSessions } from './user-session-lock.js'
import { pausePrivateAgentsForDeactivatedOwner } from './private-agent-lifecycle.js'

/** Serialize local management with handover; bound organisations are always UOA-owned. */
const lockLocalMemberships = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; actorUserId: string; userId: string },
) => {
  await tx.$queryRaw(Prisma.sql`
    SELECT id FROM organizations WHERE id = ${input.organizationId}::uuid FOR NO KEY UPDATE
  `)
  const organization = await tx.organization.findUnique({
    where: { id: input.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new Error('MEMBER_NOT_FOUND')
  if (organization.externalOrgId) throw new Error('SSO_MEMBERSHIP_MANAGED')
  const ids = [...new Set([input.actorUserId, input.userId])].sort()
  await tx.$queryRaw(Prisma.sql`
    SELECT user_id FROM organization_members
    WHERE organization_id = ${input.organizationId}::uuid
      AND user_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY user_id FOR UPDATE
  `)
  const member = (userId: string) => tx.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: input.organizationId, userId } },
    select: { role: true, deactivatedAt: true },
  })
  const actor = await member(input.actorUserId)
  if (!actor || actor.deactivatedAt || !isAdminRole(actor.role)) throw new Error('ADMIN_REQUIRED')
  const target = await member(input.userId)
  if (!target || !target.role) throw new Error('MEMBER_NOT_FOUND')
  return { actor, target }
}

const assertMutableMember = (role: MemberRole): void => {
  if (role === 'owner') throw new Error('OWNER_PROTECTED')
}

export const updateOrganizationMemberRole = async (
  prisma: PrismaClient,
  input: { actorUserId: string; organizationId: string; userId: string; role: MemberRole },
): Promise<void> => {
  await prisma.$transaction(async (transaction) => {
    if (input.role === 'owner') throw new Error('OWNER_ROLE_RESERVED')
    const { target } = await lockLocalMemberships(transaction, input)
    assertMutableMember(target.role!)
    if (input.actorUserId === input.userId) throw new Error('CANNOT_CHANGE_OWN_ROLE')
    await transaction.organizationMember.update({
      where: {
        organizationId_userId: { organizationId: input.organizationId, userId: input.userId },
      },
      data: { role: input.role },
    })
    // An organisation-wide team's owners and admins are the organisation's.
    await projectOrganizationWideMemberships(transaction, input)
    // An owner or admin outside a project edits its boards by their role
    // alone: demoted, the machine access they gave its triggers ends.
    await endStandingPoliciesForAuthorInTransaction(transaction, {
      organizationId: input.organizationId, userId: input.userId,
    })
  })
}

// Deactivation is reversible: keep the row + history, flip `deactivatedAt`, and
// on deactivate revoke the user's refresh tokens so the session cannot be
// renewed (the access token is rejected immediately in authenticateRequest).
// Refresh tokens are global per user, so this also ends sessions in any other
// org the user belongs to — acceptable for a security-sensitive action.
export const setOrganizationMemberDeactivated = async (
  prisma: PrismaClient,
  input: {
    actorUserId: string
    organizationId: string
    requestId: string
    userId: string
    deactivated: boolean
  },
): Promise<void> => {
  await prisma.$transaction(async (transaction) => {
    await lockUserSessions(transaction, input.userId)
    const { target: membership } = await lockLocalMemberships(transaction, input)
    if (input.deactivated) {
      assertMutableMember(membership.role!)
      if (input.actorUserId === input.userId) throw new Error('CANNOT_DEACTIVATE_SELF')
    }
    await transaction.organizationMember.update({
      where: {
        organizationId_userId: { organizationId: input.organizationId, userId: input.userId },
      },
      data: { deactivatedAt: input.deactivated ? new Date() : null },
    })
    // Out of the organisation is out of its organisation-wide teams; back in
    // is back in them.
    if (input.deactivated) {
      await transaction.teamMember.deleteMany({
        where: {
          team: { organizationWide: true, project: { organizationId: input.organizationId } },
          userId: input.userId,
        },
      })
    } else {
      await projectOrganizationWideMemberships(transaction, input)
    }
    if (input.deactivated && membership?.deactivatedAt === null) {
      await pausePrivateAgentsForDeactivatedOwner(transaction, input)
      // Machine access they gave any ticket trigger ends: its work runs as them.
      await endStandingPoliciesForAuthorInTransaction(transaction, {
        actor: { requestId: input.requestId, userId: input.actorUserId },
        deactivated: true,
        organizationId: input.organizationId,
        userId: input.userId,
      })
      // A PA presence is consent for this live organization member only. Keep
      // the invariant true at rest rather than merely excluding old rows while
      // assembling engagement candidates.
      await transaction.agentBinding.deleteMany({
        where: {
          principalUserId: input.userId,
          channel: { organizationId: input.organizationId },
        },
      })
    }

    if (input.deactivated) {
      await revokeUserRefreshFamilies(transaction, {
        userId: input.userId,
      })
      // Channel memberships and device tokens remain as audit/device history,
      // but an inactive member must not retain an in-app suppression target.
      await transaction.userPushSurfacePresence.deleteMany({
        where: { userId: input.userId },
      })
      await transaction.homeWidgetDesign.deleteMany({
        where: { organizationId: input.organizationId, userId: input.userId },
      })
    }
  }, AUTH_LOCK_TRANSACTION_OPTIONS)
}

/** The sole human path that changes local ownership, with both writes committed together. */
export const transferLocalOrganizationOwnership = async (
  prisma: PrismaClient,
  input: { actorUserId: string; organizationId: string; userId: string; requestId: string },
): Promise<void> => {
  await prisma.$transaction(async (tx) => {
    const { actor, target } = await lockLocalMemberships(tx, input)
    if (actor.role !== 'owner') throw new Error('OWNER_REQUIRED')
    if (input.actorUserId === input.userId) throw new Error('CANNOT_TRANSFER_TO_SELF')
    if (target.deactivatedAt) throw new Error('MEMBER_INACTIVE')
    await tx.organizationMember.update({
      where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
      data: { role: 'owner' },
    })
    await tx.organizationMember.update({
      where: { organizationId_userId: { organizationId: input.organizationId, userId: input.actorUserId } },
      data: { role: 'admin' },
    })
    for (const userId of [input.userId, input.actorUserId]) {
      await projectOrganizationWideMemberships(tx, { organizationId: input.organizationId, userId })
    }
    await writeAuditEntryInTransaction(tx, {
      organizationId: input.organizationId, actorType: 'user', actorId: input.actorUserId,
      action: 'organization.ownership_transferred', resourceType: 'organization',
      resourceId: input.organizationId, outcome: 'success', requestId: input.requestId,
      ipAddress: null, userAgent: null,
      metadata: { newOwnerId: input.userId, previousOwnerId: input.actorUserId, previousOwnerRole: 'admin' },
    })
  }, AUTH_LOCK_TRANSACTION_OPTIONS)
}
