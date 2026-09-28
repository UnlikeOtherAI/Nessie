import type { FastifyInstance } from 'fastify'
import {
  CommsEndpointEnrollInputSchema,
  CommsEndpointListResponseSchema,
  isAdminActor,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { eligibleCommsAssignees, visibleCommsTeamIds } from '../services/comms/access.js'
import { syncCommsMailboxEndpoint } from '../services/comms/mailbox-sync.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const IdParamsSchema = z.object({ id: z.string().uuid() }).strict()
const GrantParamsSchema = IdParamsSchema.extend({ userId: z.string().uuid() }).strict()
const SyncInputSchema = z.object({ history: z.boolean() }).strict()
const GrantInputSchema = z.object({
  role: z.enum(['responder', 'manager']),
}).strict()
const RemoveGrantInputSchema = z.object({ remove: z.literal(true) }).strict()
const MonitorInputSchema = z.object({ monitorUserId: z.string().uuid() }).strict()
const ActivateInputSchema = z.object({
  priorSenderStoppedAt: z.string().datetime(),
  handoverReference: z.string().trim().min(8).max(500),
}).strict()

export const registerCustomerCommsEndpointRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const manageable = async (actor: Parameters<typeof visibleCommsTeamIds>[1], id: string) => {
    if (!isAdminActor(actor)) return null
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    return prisma.commsEndpoint.findFirst({
      where: {
        id,
        organizationId: actor.tenant.organizationId,
        teamId: { in: teamIds },
        grants: { some: { userId: actor.actor.actorId, role: 'manager' } },
      },
      include: { mailboxConnection: true },
    })
  }

  app.get('/api/comms/endpoints', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    const endpoints = await prisma.commsEndpoint.findMany({
      where: {
        organizationId: actor.tenant.organizationId,
        teamId: { in: teamIds },
      },
      include: {
        mailboxConnection: { select: { status: true } },
        grants: { where: { userId: actor.actor.actorId } },
      },
      orderBy: { label: 'asc' },
    })
    const availableMailboxes = isAdminActor(actor)
      ? await prisma.mailboxConnection.findMany({
        where: {
          organizationId: actor.tenant.organizationId,
          teamId: { in: teamIds },
          commsEndpoint: null,
        },
        select: { id: true, label: true, address: true, teamId: true },
        orderBy: { label: 'asc' },
      })
      : []
    return createApiResponse(CommsEndpointListResponseSchema.parse({
      endpoints: endpoints.map((endpoint) => ({
        id: endpoint.id,
        label: endpoint.label,
        address: endpoint.address,
        provider: endpoint.provider,
        teamId: endpoint.teamId,
        status: endpoint.status,
        canRead: true,
        canReply: endpoint.status === 'active'
          && endpoint.provider === 'email'
          && endpoint.mailboxConnection?.status === 'active'
          && ['responder', 'manager'].includes(endpoint.grants[0]?.role ?? ''),
        canSync: endpoint.provider === 'email'
          && endpoint.mailboxConnection?.status === 'active'
          && endpoint.grants[0]?.role === 'manager' && isAdminActor(actor),
        canManage: endpoint.grants[0]?.role === 'manager' && isAdminActor(actor),
        historyComplete: endpoint.historyCompleteAt !== null,
        historyTruncated: endpoint.historyTruncated,
        activatedAt: endpoint.senderActivatedAt?.toISOString() ?? null,
        health: endpoint.mailboxConnection?.status === 'active'
          ? 'healthy' : endpoint.lastSyncError ? 'needs_attention' : 'unavailable',
      })),
      availableMailboxes: availableMailboxes.map((mailbox) => ({
        id: mailbox.id,
        label: mailbox.label,
        address: mailbox.address,
        teamId: mailbox.teamId,
      })),
    }))
  })

  app.post('/api/comms/endpoints', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    if (!isAdminActor(actor)) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only an administrator can enrol a shared mailbox')
    }
    const input = parseInput(CommsEndpointEnrollInputSchema, request.body, reply)
    if (!input) return reply
    const mailbox = await prisma.mailboxConnection.findFirst({
      where: {
        id: input.mailboxConnectionId,
        organizationId: actor.tenant.organizationId,
        teamId: { not: null },
      },
    })
    if (!mailbox?.teamId) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Shared mailbox not found')
    }
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    if (!teamIds.includes(mailbox.teamId)) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Join this team before enrolling its mailbox')
    }
    const endpoint = await prisma.commsEndpoint.upsert({
      where: { mailboxConnectionId: mailbox.id },
      update: {},
      create: {
        organizationId: actor.tenant.organizationId,
        teamId: mailbox.teamId,
        provider: 'email',
        externalAccountId: mailbox.id,
        mailboxConnectionId: mailbox.id,
        label: mailbox.label,
        address: mailbox.address,
        monitorUserId: actor.actor.actorId,
        // Enrollment starts with read-only history. Sending authority is a
        // separate account cutover, after its prior sender is stopped.
        status: 'read_only',
        grants: { create: {
          userId: actor.actor.actorId,
          role: 'manager',
          grantedByUserId: actor.actor.actorId,
        } },
      },
    })
    return createApiResponse({ id: endpoint.id })
  })

  app.post('/api/comms/endpoints/:id/sync', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const body = parseInput(SyncInputSchema, request.body, reply)
    if (!params || !body) return reply
    const teamIds = await visibleCommsTeamIds(prisma, actor)
    const endpoint = await prisma.commsEndpoint.findFirst({
      where: {
        id: params.id,
        organizationId: actor.tenant.organizationId,
        teamId: { in: teamIds },
      },
    })
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const manager = await manageable(actor, endpoint.id)
    if (!manager) return sendApiError(reply, 403, 'SYNC_FORBIDDEN', 'Endpoint manager access is required')
    try {
      const result = await syncCommsMailboxEndpoint(prisma, {
        endpointId: endpoint.id,
        organizationId: actor.tenant.organizationId,
        actorUserId: actor.actor.actorId,
        history: body.history,
      }, {
        encryptionSecret: deps.encryptionKeyRing,
        threadTokenSecret: deps.authSecret,
      })
      return createApiResponse(result)
    } catch {
      return sendApiError(reply, 502, 'MAILBOX_SYNC_FAILED', 'Mailbox refresh failed')
    }
  })

  app.get('/api/comms/endpoints/:id/grants', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const grants = await prisma.commsEndpointGrant.findMany({
      where: { endpointId: endpoint.id },
      orderBy: { createdAt: 'asc' },
    })
    const users = await prisma.user.findMany({
      where: { id: { in: grants.map((grant) => grant.userId) } },
      select: { id: true, displayName: true },
    })
    const labels = new Map(users.map((user) => [user.id, user.displayName]))
    return createApiResponse({
      grants: grants.map((grant) => ({
        userId: grant.userId,
        displayName: labels.get(grant.userId) ?? 'Unknown member',
        role: grant.role,
      })),
      monitorUserId: endpoint.monitorUserId,
      canManage: true,
    })
  })

  app.get('/api/comms/endpoints/:id/grant-candidates', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const users = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId])
    return createApiResponse({ users })
  })

  app.put('/api/comms/endpoints/:id/grants/:userId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(GrantParamsSchema, request.params, reply, 'params')
    const input = parseInput(GrantInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId])
    if (!eligible.some((user) => user.id === params.userId)) {
      return sendApiError(reply, 409, 'MEMBER_NOT_ELIGIBLE', 'Choose a current member of this team')
    }
    const grant = await prisma.commsEndpointGrant.upsert({
      where: { endpointId_userId: { endpointId: endpoint.id, userId: params.userId } },
      update: { role: input.role, grantedByUserId: actor.actor.actorId },
      create: {
        endpointId: endpoint.id,
        userId: params.userId,
        role: input.role,
        grantedByUserId: actor.actor.actorId,
      },
    })
    return createApiResponse({ userId: grant.userId, role: grant.role })
  })

  app.delete('/api/comms/endpoints/:id/grants/:userId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(GrantParamsSchema, request.params, reply, 'params')
    const input = parseInput(RemoveGrantInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    if (endpoint.monitorUserId === params.userId) {
      return sendApiError(reply, 409, 'MONITOR_REQUIRED', 'Choose another monitor first')
    }
    const managers = await prisma.commsEndpointGrant.count({
      where: { endpointId: endpoint.id, role: 'manager' },
    })
    const target = await prisma.commsEndpointGrant.findUnique({
      where: { endpointId_userId: { endpointId: endpoint.id, userId: params.userId } },
    })
    if (target?.role === 'manager' && managers <= 1) {
      return sendApiError(reply, 409, 'MANAGER_REQUIRED', 'Keep at least one endpoint manager')
    }
    await prisma.commsEndpointGrant.deleteMany({
      where: { endpointId: endpoint.id, userId: params.userId },
    })
    return createApiResponse({ removed: true })
  })

  app.patch('/api/comms/endpoints/:id/monitor', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(MonitorInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const grant = await prisma.commsEndpointGrant.findUnique({
      where: {
        endpointId_userId: { endpointId: endpoint.id, userId: input.monitorUserId },
      },
    })
    if (!grant) {
      return sendApiError(reply, 409, 'MONITOR_GRANT_REQUIRED', 'Grant this member response access first')
    }
    const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId])
    if (!eligible.some((user) => user.id === input.monitorUserId)) {
      return sendApiError(reply, 409, 'MONITOR_NOT_ELIGIBLE', 'Choose a current team member')
    }
    await prisma.commsEndpoint.update({
      where: { id: endpoint.id },
      data: { monitorUserId: input.monitorUserId },
    })
    return createApiResponse({ monitorUserId: input.monitorUserId })
  })

  app.post('/api/comms/endpoints/:id/activate', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdParamsSchema, request.params, reply, 'params')
    const input = parseInput(ActivateInputSchema, request.body, reply)
    if (!params || !input) return reply
    const endpoint = await manageable(actor, params.id)
    if (!endpoint) return sendApiError(reply, 404, 'NOT_FOUND', 'Endpoint not found')
    const stoppedAt = new Date(input.priorSenderStoppedAt)
    if (stoppedAt.getTime() > Date.now()
      || endpoint.mailboxConnection?.status !== 'active'
      || !endpoint.historyCompleteAt || !endpoint.lastSyncedAt
      || Date.now() - endpoint.lastSyncedAt.getTime() > 24 * 60 * 60 * 1000
      || !endpoint.monitorUserId) {
      return sendApiError(reply, 409, 'HANDOVER_NOT_READY', 'Complete history sync, name a monitor and verify the account')
    }
    const monitor = await prisma.commsEndpointGrant.findUnique({
      where: {
        endpointId_userId: { endpointId: endpoint.id, userId: endpoint.monitorUserId },
      },
    })
    if (!monitor) {
      return sendApiError(reply, 409, 'MONITOR_GRANT_REQUIRED', 'The monitor needs response access')
    }
    const eligible = await eligibleCommsAssignees(prisma, actor, [endpoint.teamId])
    if (!eligible.some((user) => user.id === endpoint.monitorUserId)) {
      return sendApiError(reply, 409, 'MONITOR_NOT_ELIGIBLE', 'The monitor no longer belongs to this team')
    }
    await prisma.commsEndpoint.update({
      where: { id: endpoint.id },
      data: {
        status: 'active',
        priorSenderStoppedAt: stoppedAt,
        handoverReference: input.handoverReference,
        senderActivatedByUserId: actor.actor.actorId,
        senderActivatedAt: new Date(),
      },
    })
    return createApiResponse({ activated: true })
  })
}
