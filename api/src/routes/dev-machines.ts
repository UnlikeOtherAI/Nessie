import { createMcpSecretResolver, devT3Connection, linkedDevInterrupt, linkedThreadLog } from '@nessie/mcp-manage'
import { interruptPausedDevThreads, changeDevPause, devMachineSettings, readDevMachines,
  readT3Computers, readT3SessionLists, setT3SessionList, verifiedDevEnvironmentMachine } from '@nessie/executor-manage'
import { DevPauseBodySchema, DevPauseSchema, DevMachinesResponseSchema, DevMachineSettingsSchema,
  DevMachineSettingsUpdateSchema, T3SessionListsSchema, T3ComputersSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { recordAgentSteeringNotice } from '../services/dev-session-steering-notice.js'
import { getTask } from '../services/tasks.js'
import { withT3OrganizeAccess } from '../services/dev-thread-organize.js'
import { registerBuilderellaRoutes } from './dev-builderella.js'
import { registerDevThreadOrganizeRoutes } from './dev-thread-organize.js'
import { registerDevBuildRoutes } from './dev-builds.js'
import { devPauseNames, hydrateDevMachines } from './dev-machine-display.js'
import type { RouteDeps } from './types.js'

export const registerDevMachineRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerBuilderellaRoutes(app, deps)
  registerDevBuildRoutes(app, deps)
  registerDevThreadOrganizeRoutes(app, deps)
  app.get('/api/v1/executors/dev/machines/t3-sessions', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(z.object({ executorId: z.string().uuid().optional() }).strict(), request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'no-store')
    const lists = await readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, query.executorId)
    return createApiResponse(T3SessionListsSchema.parse(await withT3OrganizeAccess(deps, actor, lists)))
  })
  app.put('/api/v1/executors/:id/t3-sessions', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ id: z.string().uuid() }), request.params, reply)
    if (!params) return reply
    const body = parseInput(z.object({ enabled: z.boolean() }).strict(), request.body, reply)
    if (!body) return reply
    if (!await setT3SessionList(deps.prisma, actor, params.id, body.enabled)) {
      return sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
    }
    return reply.status(204).send()
  })
  const resolveAuthorizedLink = async (
    actor: NonNullable<ReturnType<RouteDeps['requireActorContext']>>,
    machineId: string,
    threadId: string,
  ) => {
    const teamId = actor.tenant.teamId
    if (!teamId) return null
    const envs = await deps.prisma.devEnvironment.findMany({
      where: { organizationId: actor.tenant.organizationId, teamId, machineId },
      select: { id: true, instanceId: true },
      take: 20,
    })
    const scope = { organizationId: actor.tenant.organizationId, teamId }
    const verified = await Promise.all(envs.map(async env => env.instanceId
      && await verifiedDevEnvironmentMachine(deps.prisma, scope, env.instanceId, machineId) ? env : null))
    const envById = new Map(verified.flatMap(env => env ? [[env.id, env] as const] : []))
    if (!envById.size) return null
    const link = await deps.prisma.devThreadLink.findFirst({
      where: {
        organizationId: actor.tenant.organizationId,
        teamId,
        environmentId: { in: [...envById.keys()] },
        threadId,
      },
    })
    if (!link) return null
    const visible = await getTask(
      deps.prisma,
      link.taskId,
      actor.tenant.organizationId,
      await deps.taskVisibilityFor(actor),
      actor.actor.actorId,
      actor.actionContext.uoaIdentity,
      deps.personDisplays,
    )
    if (!visible) return null
    return { link, env: envById.get(link.environmentId) ?? null }
  }

  app.get('/api/v1/executors/:id/t3-sessions/:threadId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(
      z.object({ id: z.string().uuid(), threadId: z.string().min(1).max(512) }),
      request.params,
      reply,
    )
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    const lists = await readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, params.id)
    const [list] = await withT3OrganizeAccess(deps, actor, lists)
    if (!list) return sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
    const row = list.snapshot?.rows.find(candidate => candidate.id === params.threadId) ?? null
    const authorized = await resolveAuthorizedLink(actor, params.id, params.threadId)
    if (!row && !authorized) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Session was not found on this computer.')
    }
    const providerMap = new Map<string, { provider: string; models: Set<string> }>()
    for (const candidate of list.snapshot?.rows ?? []) {
      const provider = candidate.provider?.trim()
      if (!provider) continue
      const entry = providerMap.get(provider) ?? { provider, models: new Set<string>() }
      if (candidate.model?.trim()) entry.models.add(candidate.model.trim())
      providerMap.set(provider, entry)
    }
    const providers = [...providerMap.values()].map(entry => ({
      provider: entry.provider,
      models: [...entry.models].sort(),
    }))
    let messages: Array<{ id: string; kind: string; text: string; at: string | null }> = []
    if (authorized?.link.threadId && authorized.env?.instanceId) {
      try {
        const { client } = await devT3Connection(
          deps.prisma,
          createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
          actor.tenant.organizationId,
          authorized.env.instanceId,
          null,
        )
        const log = await linkedThreadLog(deps.prisma, client, authorized.link, { limit: 60 }, null)
        messages = log.entries.map(entry => ({
          id: entry.id, kind: entry.kind, text: entry.text, at: entry.at,
        }))
      } catch { /* Fall back to snapshot metadata when live T3 relay is unreachable. */ }
    }
    const agent = authorized?.link ? await deps.prisma.agent.findUnique({
      where: { id: authorized.link.agentId }, select: { id: true, name: true },
    }) : null
    return createApiResponse({
      executorId: list.executorId,
      machineLabel: list.label,
      environmentId: list.snapshot?.environmentId ?? null,
      threadId: params.threadId,
      session: row,
      providers,
      messages,
      launchingAgent: agent,
      canSend: Boolean(authorized?.link.threadId && authorized.env?.instanceId),
    })
  })
  app.post('/api/v1/executors/:id/t3-sessions/:threadId/send', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(
      z.object({ id: z.string().uuid(), threadId: z.string().min(1).max(512) }),
      request.params,
      reply,
    )
    if (!params) return reply
    const body = parseInput(z.object({
      message: z.string().min(1).max(32_000),
      provider: z.string().min(1).max(60).optional(),
      model: z.string().min(1).max(120).optional(),
      steer: z.boolean().optional(),
      clientActionId: z.string().min(1).max(120).optional(),
    }).strict(), request.body, reply)
    if (!body) return reply
    const lists = await readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, params.id)
    const list = lists[0]
    if (!list) return sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
    if (!list.available) {
      return sendApiError(reply, 409, 'COMPUTER_PAUSED', 'This computer is paused or unavailable for work.')
    }
    const authorized = await resolveAuthorizedLink(actor, params.id, params.threadId)
    if (!authorized?.link.threadId || !authorized.env?.instanceId) {
      return sendApiError(
        reply,
        409,
        'SESSION_NOT_LINKED',
        'This local T3 session is read-only until linked to a Dev environment.',
      )
    }
    // Only the ticket service can bind a send to the live assignment and turn receipt.
    if (authorized.link.fencedAt || await deps.prisma.devTicketWriter.count({ where: { id: authorized.link.id } })) {
      return sendApiError(reply, 409, 'SESSION_READ_ONLY', 'Use the ticket to continue this session.')
    }
    const { client } = await devT3Connection(
      deps.prisma,
      createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
      actor.tenant.organizationId,
      authorized.env.instanceId,
      null,
    )
    const requestKey = body.clientActionId
      ? `${authorized.link.id}/${body.clientActionId}`
      : `${authorized.link.id}/${randomUUID()}`
    await client.send(authorized.link.threadId, body.message, requestKey)
    await deps.prisma.devThreadLink.updateMany({
      where: { id: authorized.link.id, threadId: authorized.link.threadId, updatedAt: authorized.link.updatedAt },
      data: { updatedAt: new Date() },
    })
    const notice = await recordAgentSteeringNotice(deps.prisma, {
      organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId,
      executorId: list.executorId,
      sessionId: params.threadId,
      source: 't3',
      steeredByUserId: actor.actor.actorId,
      admittedLinkId: authorized.link.id,
      requestKey,
      message: body.message,
      provider: body.provider,
      model: body.model,
    })
    return createApiResponse({
      delivered: true,
      notifiedAgents: notice.notifiedThreads,
      steeredAt: new Date().toISOString(),
    })
  })
  app.get('/api/v1/executors/dev/machines/t3-connect', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    const computers = await readT3Computers(deps.prisma, deps.encryptionKeyRing, actor)
    return createApiResponse(T3ComputersSchema.parse(computers))
  })
  app.get('/api/v1/executors/dev/machines', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    const machines = await readDevMachines(deps.prisma, deps.encryptionKeyRing, actor)
    return createApiResponse(DevMachinesResponseSchema.parse({
      machines: await hydrateDevMachines(deps, actor, machines),
    }))
  })
  app.route({ method: ['GET', 'PUT'], url: '/api/v1/executors/:id/dev-settings', handler: async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ id: z.string().uuid() }), request.params, reply)
    if (!params) return reply
    const body = request.method === 'PUT' ? parseInput(DevMachineSettingsUpdateSchema, request.body, reply) : undefined
    if (request.method === 'PUT' && !body) return reply
    const settings = await devMachineSettings(deps.prisma, deps.encryptionKeyRing, actor, params.id, body ?? undefined)
    if (!settings) return sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(DevMachineSettingsSchema.parse(settings))
  } })
  app.route({ method: ['POST', 'DELETE'], url: '/api/v1/executors/:id/dev-pause', handler: async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ id: z.string().uuid() }), request.params, reply)
    if (!params) return reply
    const body = request.method === 'POST' ? parseInput(DevPauseBodySchema, request.body, reply) : null
    if (request.method === 'POST' && !body) return reply
    const outcome = await changeDevPause(deps.prisma, deps.encryptionKeyRing, actor, params.id, body ?? null)
    if (!outcome) return sendApiError(reply, 404, 'EXECUTOR_NOT_FOUND', 'Computer is unavailable.')
    if (outcome.error) return sendApiError(reply, 400, outcome.error, 'Choose a future time.')
    if (outcome.resumed) return reply.status(204).send()
    await interruptPausedDevThreads(deps.prisma, params.id, linkedDevInterrupt(deps.prisma,
      createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)), deps.humanAuthority)
    const stamp = (await devPauseNames(deps, actor, [params.id])).get(params.id)
    return createApiResponse(DevPauseSchema.parse({ ...outcome.pause,
      by: stamp?.at === outcome.pause.pausedAt ? stamp.by : null }))
  } })
}
