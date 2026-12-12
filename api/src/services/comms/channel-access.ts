import type { PrismaClient } from '@prisma/client'
import { captureCommsSourceAuthority, consumeTeamMembershipSnapshot, prepareTeamMembershipSnapshot } from '@nessie/team-admin'
import type { z } from 'zod'

import type { AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from '../../routes/types.js'
import { CommsChannelError } from './channel-error.js'
import { eligibleCommsAssignees } from './access.js'
import { findManagedCommsEndpoint } from './endpoint-manager.js'
import type { ActivateInputSchema, GrantInputSchema, MonitorInputSchema } from './channel-inputs.js'

type ChannelAccessDeps = Pick<RouteDeps, 'prisma' | 'uoaAssuranceResolver' | 'uoaIdentityDirectory'>

export const requireManagedChannel = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, endpointId: string,
) => {
  const endpoint = await findManagedCommsEndpoint(prisma, actor, endpointId)
  if (!endpoint) throw new CommsChannelError(404, 'NOT_FOUND', 'Endpoint not found')
  return endpoint
}

export const listChannelGrants = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext, endpointId: string,
) => {
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  const grants = await prisma.commsEndpointGrant.findMany({
    where: { endpointId: endpoint.id },
    orderBy: { createdAt: 'asc' },
  })
  const users = await prisma.user.findMany({
    where: { id: { in: grants.map((grant) => grant.userId) } },
    select: { id: true, displayName: true },
  })
  const labels = new Map(users.map((user) => [user.id, user.displayName]))
  return {
    grants: grants.map((grant) => ({
      userId: grant.userId,
      displayName: labels.get(grant.userId) ?? 'Unknown member',
      role: grant.role,
    })),
    monitorUserId: endpoint.monitorUserId,
    canManage: true,
  }
}

export const listChannelGrantCandidates = async (
  deps: ChannelAccessDeps,
  actor: AuthorizedActionContext, endpointId: string,
) => {
  const { prisma } = deps
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  const users = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], deps.uoaIdentityDirectory)
  return { users }
}

export const setChannelGrant = async (
  deps: ChannelAccessDeps,
  actor: AuthorizedActionContext, endpointId: string, userId: string,
  input: z.infer<typeof GrantInputSchema>,
) => {
  const { prisma } = deps
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], deps.uoaIdentityDirectory)
  if (!eligible.some((user) => user.id === userId)) {
    throw new CommsChannelError(409, 'MEMBER_NOT_ELIGIBLE', 'Choose a current member of this team')
  }
  const grant = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
    const previous = await tx.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId: endpoint.id, userId } },
    })
    if (previous?.role === 'manager' && input.role === 'responder') {
      const managers = await tx.commsEndpointGrant.count({
        where: { endpointId: endpoint.id, role: 'manager' },
      })
      if (managers <= 1) return null
    }
    const updated = await tx.commsEndpointGrant.upsert({
      where: { endpointId_userId: { endpointId: endpoint.id, userId } },
      update: { role: input.role, grantedByUserId: actor.actor.actorId },
      create: {
        endpointId: endpoint.id,
        userId,
        role: input.role,
        grantedByUserId: actor.actor.actorId,
      },
    })
    await tx.commsConversation.updateMany({
      where: { streams: { some: { stream: { endpointId: endpoint.id } } } },
      data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
    })
    await tx.commsActivity.create({ data: {
      organizationId: actor.tenant.organizationId,
      endpointId: endpoint.id,
      actorUserId: actor.actor.actorId,
      kind: 'grant_changed',
      detail: { userId, from: previous?.role ?? null, to: input.role },
    } })
    return updated
  })
  if (!grant) {
    throw new CommsChannelError(409, 'MANAGER_REQUIRED', 'Keep at least one endpoint manager')
  }
  return { userId: grant.userId, role: grant.role }
}

export const removeChannelGrant = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext, endpointId: string, userId: string,
) => {
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  const removed = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
    const current = await tx.commsEndpoint.findUniqueOrThrow({
      where: { id: endpoint.id }, select: { monitorUserId: true },
    })
    if (current.monitorUserId === userId) return 'monitor'
    const target = await tx.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId: endpoint.id, userId } },
    })
    if (!target) return 'absent'
    if (target.role === 'manager') {
      const managers = await tx.commsEndpointGrant.count({
        where: { endpointId: endpoint.id, role: 'manager' },
      })
      if (managers <= 1) return 'last_manager'
    }
    await tx.commsEndpointGrant.delete({ where: { id: target.id } })
    await tx.commsConversation.updateMany({
      where: { streams: { some: { stream: { endpointId: endpoint.id } } } },
      data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
    })
    await tx.commsActivity.create({ data: {
      organizationId: actor.tenant.organizationId,
      endpointId: endpoint.id,
      actorUserId: actor.actor.actorId,
      kind: 'grant_changed',
      detail: { userId, from: target.role, to: null },
    } })
    return 'removed'
  })
  if (removed === 'monitor') {
    throw new CommsChannelError(409, 'MONITOR_REQUIRED', 'Choose another monitor first')
  }
  if (removed === 'last_manager') {
    throw new CommsChannelError(409, 'MANAGER_REQUIRED', 'Keep at least one endpoint manager')
  }
  return { removed: true }
}

export const setChannelMonitor = async (
  deps: ChannelAccessDeps,
  actor: AuthorizedActionContext, endpointId: string,
  input: z.infer<typeof MonitorInputSchema>,
) => {
  const { prisma } = deps
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  const grant = await prisma.commsEndpointGrant.findUnique({
    where: {
      endpointId_userId: { endpointId: endpoint.id, userId: input.monitorUserId },
    },
  })
  if (grant?.role !== 'manager') {
    throw new CommsChannelError(409, 'MONITOR_GRANT_REQUIRED', 'Grant this member manager access first')
  }
  const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], deps.uoaIdentityDirectory)
  if (!eligible.some((user) => user.id === input.monitorUserId)) {
    throw new CommsChannelError(409, 'MONITOR_NOT_ELIGIBLE', 'Choose a current team member')
  }
  const targetMembership = actor.actionContext.uoaIdentity
    ? await prepareTeamMembershipSnapshot(prisma, actor, deps.uoaAssuranceResolver) : null
  const changed = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpoint.id}))`
    if (targetMembership && !(await consumeTeamMembershipSnapshot(tx, targetMembership, {
      organizationId: actor.tenant.organizationId, teamId: endpoint.teamId,
    })).some(member => member.userId === input.monitorUserId
      && (endpoint.grantRequired || ['owner', 'admin'].includes(member.role)))) return false
    const currentGrant = await tx.commsEndpointGrant.findUnique({
      where: { endpointId_userId: {
        endpointId: endpoint.id, userId: input.monitorUserId,
      } }, select: { role: true },
    })
    if (currentGrant?.role !== 'manager') return false
    await tx.commsEndpoint.update({
      where: { id: endpoint.id },
      data: {
        monitorUserId: input.monitorUserId,
        monitorAuthorityRevision: { increment: 1 },
        monitorAuthorizationOrigin: await captureCommsSourceAuthority(tx, {
          organizationId: actor.tenant.organizationId, teamId: endpoint.teamId, userId: actor.actor.actorId,
        }, actor),
        syncHealthCode: 'not_synced',
        lastSyncAttemptAt: null,
        lastSyncError: null,
      },
    })
    await tx.commsActivity.create({ data: {
      organizationId: actor.tenant.organizationId,
      endpointId: endpoint.id,
      actorUserId: actor.actor.actorId,
      kind: 'monitor_changed',
      detail: { fromUserId: endpoint.monitorUserId, toUserId: input.monitorUserId },
    } })
    return true
  })
  if (!changed) {
    throw new CommsChannelError(409, 'MONITOR_GRANT_REQUIRED', 'Grant this member manager access first')
  }
  return { monitorUserId: input.monitorUserId }
}

export const activateChannelSender = async (
  deps: ChannelAccessDeps,
  actor: AuthorizedActionContext, endpointId: string,
  input: z.infer<typeof ActivateInputSchema>,
) => {
  const { prisma } = deps
  const endpoint = await requireManagedChannel(prisma, actor, endpointId)
  if (endpoint.provider !== 'email') {
    // The handover form is for a mailbox moving off another sender; a
    // Facebook or Instagram channel turns replies on with its own switch,
    // and a website chat sends from the moment it is created.
    throw new CommsChannelError(409, 'PROVIDER_UNSUPPORTED', endpoint.provider === 'web'
      ? 'A website chat replies from the moment it is created'
      : 'Use the replies switch for this channel')
  }
  const stoppedAt = new Date(input.priorSenderStoppedAt)
  if (stoppedAt.getTime() > Date.now()
    || endpoint.mailboxConnection?.status !== 'active'
    || !endpoint.historyCompleteAt || !endpoint.lastSyncedAt
    || Date.now() - endpoint.lastSyncedAt.getTime() > 24 * 60 * 60 * 1000
    || !endpoint.monitorUserId) {
    throw new CommsChannelError(409, 'HANDOVER_NOT_READY', 'Complete history sync, name a monitor and verify the account')
  }
  const monitor = await prisma.commsEndpointGrant.findUnique({
    where: {
      endpointId_userId: { endpointId: endpoint.id, userId: endpoint.monitorUserId },
    },
  })
  if (!monitor) {
    throw new CommsChannelError(409, 'MONITOR_GRANT_REQUIRED', 'The monitor needs response access')
  }
  const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId], deps.uoaIdentityDirectory)
  if (!eligible.some((user) => user.id === endpoint.monitorUserId)) {
    throw new CommsChannelError(409, 'MONITOR_NOT_ELIGIBLE', 'The monitor no longer belongs to this team')
  }
  await prisma.$transaction(async (tx) => {
    await tx.commsEndpoint.update({
      where: { id: endpoint.id },
      data: {
        status: 'active',
        priorSenderStoppedAt: stoppedAt,
        handoverReference: input.handoverReference,
        senderActivatedByUserId: actor.actor.actorId,
        senderActivatedAt: new Date(),
      },
    })
    await tx.commsConversation.updateMany({
      where: { streams: { some: { stream: { endpointId: endpoint.id } } } },
      data: { sendFenceRevision: { increment: 1 }, revision: { increment: 1 } },
    })
    await tx.commsActivity.create({ data: {
      organizationId: actor.tenant.organizationId,
      endpointId: endpoint.id,
      actorUserId: actor.actor.actorId,
      kind: 'sender_activated',
      detail: { priorSenderStoppedAt: stoppedAt.toISOString(),
        handoverReference: input.handoverReference },
    } })
  })
  return { activated: true }
}
