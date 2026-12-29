import { agentRealtimeScopes, memberCanUseTeamSection, selectedTeamIdOf } from '@nessie/db'
import { getExecutorForManagement } from '@nessie/executor-manage'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { DevEnvironmentCreateSchema, DevEnvironmentUpdateSchema, DevEnvironmentSchema,
  DevEnvironmentsResponseSchema, type AuthorizedActionContext } from '@nessie/schemas'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { changeEnvironment, devEnvironments, grantPreapprovedDevEnvironmentAgents, presentEnvironment,
  DevAccessError } from '../services/dev-environments.js'
import type { RouteDeps } from './types.js'

export function registerDevEnvironmentRoutes(app: FastifyInstance, deps: RouteDeps) {
  const { prisma, requireActorContext, requireUserActor } = deps
  const resolver = createMcpSecretResolver(prisma, deps.encryptionKeyRing)
  app.get('/api/v1/executors/dev/environments', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const { viewer, error } = await devViewerFor(prisma, actor)
    if (!viewer) return sendApiError(reply, 403, 'FORBIDDEN', error)
    return createApiResponse(DevEnvironmentsResponseSchema.parse(await devEnvironments(prisma, resolver, viewer)))
  })

  const mutate = async (actor: AuthorizedActionContext, reply: FastifyReply,
    change: Parameters<typeof changeEnvironment>[2]) => {
    const { viewer, error } = await devViewerFor(prisma, actor)
    if (!viewer) return sendApiError(reply, 403, 'FORBIDDEN', error)
    try {
      const result = await updateEnvironment(prisma, resolver, actor, viewer, change, deps.realtimeHub)
      return result ? createApiResponse(result) : reply.code(204).send()
    } catch (error) {
      if (!(error instanceof DevAccessError)) throw error
      if (error.code === 'REGISTRATION_UNAVAILABLE') return sendApiError(reply, 409, error.code,
        'Connect T3 Code for the selected team in Dev → Machines, then choose Use for Dev.')
      if (error.code === 'HOST_NOT_VERIFIED') return sendApiError(reply, 409, error.code,
        'Open T3 Code on this Computer, enable T3 Connect and select the connection it reports.')
      return sendApiError(reply, error.code === 'NOT_FOUND' ? 404 : 409, error.code,
        error.code === 'NOT_FOUND'
          ? 'Environment or computer not found in the selected team.'
          : 'Wait for this environment’s active sessions to finish before changing its Computer.')
    }
  }

  app.post('/api/v1/executors/dev/environments', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const input = DevEnvironmentCreateSchema.safeParse(request.body)
    if (!input.success) return sendApiError(reply, 400, 'INVALID_INPUT', 'Invalid environment.')
    return mutate(actor, reply, { action: 'create', ...input.data })
  })
  const params = z.object({ id: z.string().uuid() })
  app.patch('/api/v1/executors/dev/environments/:id', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const path = params.safeParse(request.params)
    const body = DevEnvironmentUpdateSchema.safeParse(request.body)
    if (!path.success || !body.success) return sendApiError(reply, 400, 'INVALID_INPUT', 'Invalid environment.')
    return mutate(actor, reply, { action: 'update', ...path.data, ...body.data })
  })
  app.delete('/api/v1/executors/dev/environments/:id', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const path = params.safeParse(request.params)
    if (!path.success) return sendApiError(reply, 404, 'NOT_FOUND', 'Environment not found.')
    return mutate(actor, reply, { action: 'delete', ...path.data })
  })
}

export async function devViewerFor(prisma: RouteDeps['prisma'], actor: AuthorizedActionContext) {
  const viewerFor = async (actor: AuthorizedActionContext) => {
    const teamId = selectedTeamIdOf(actor.tenant)
    if (!actor.tenant.teamId || actor.actionContext.teamId && actor.actionContext.teamId !== teamId) return null
    const admission = await consumeActorHumanAuthority(prisma, actor)
    if (admission?.status !== 'allowed' || (admission.entitlements.kind === 'uoa'
      && !admission.entitlements.teamIds.includes(teamId))) return null
    if (admission.entitlements.kind === 'local' && !await prisma.teamMember.count({
      where: { teamId, userId: actor.actor.actorId },
    })) return null
    return { organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
      uoaMembershipVerified: admission.entitlements.kind === 'uoa' }
  }
  const viewer = await viewerFor(actor)
  if (!viewer) return { error: 'Membership in the selected team is required.' }
  if (!await memberCanUseTeamSection(prisma, viewer.teamId, viewer.userId, 'dev')) {
    return { error: 'Ask a team administrator for access to Dev.' }
  }
  return { viewer }
}

export async function updateEnvironment(
  prisma: RouteDeps['prisma'], resolver: ReturnType<typeof createMcpSecretResolver>, actor: AuthorizedActionContext,
  viewer: import('../services/dev-environments.js').DevViewer, change: Parameters<typeof changeEnvironment>[2],
  realtime?: Pick<RouteDeps['realtimeHub'], 'publishWs'> | null,
) {
  if (change.action !== 'delete' && change.machineId
    && !await getExecutorForManagement(prisma, actor, change.machineId)) {
    throw new DevAccessError('NOT_FOUND')
  }
  const row = await prisma.$transaction(tx => changeEnvironment(tx, viewer, change))
  if (!row) return null
  if (change.action === 'create' && row.instanceId) {
    const granted = await grantPreapprovedDevEnvironmentAgents(prisma, viewer, row.instanceId)
    for (const agentId of granted) {
      await realtime?.publishWs(
        await agentRealtimeScopes(prisma, { agentId, organizationId: viewer.organizationId }),
        { data: { agentId }, event: 'agent.updated' },
      )
    }
  }
  return DevEnvironmentSchema.parse(await presentEnvironment(prisma, resolver, row, viewer))
}
