import type { T3SessionDeps } from '../services/dev-t3-local-session.js'
import type { AuthorizedActionContext, DevPause, DevPauseBody } from '@nessie/schemas'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { createHash } from 'node:crypto'
import { createMcpSecretResolver, linkedDevInterrupt } from '@nessie/mcp-manage'
import { interruptPausedDevThreads, changeDevPause, devMachineSettings, readDevMachines,
  readT3Computers, readT3SessionLists, setT3SessionList } from '@nessie/executor-manage'
import { DevPauseBodySchema, DevPauseSchema, DevMachinesResponseSchema, DevMachineSettingsSchema,
  DevMachineSettingsUpdateSchema, DevFeaturesSchema, T3SessionListsSchema, T3ComputersSchema } from '@nessie/schemas'
import { isOtherCodingSessionsEnabled } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { withT3OrganizeAccess } from '../services/dev-thread-organize.js'
import { registerBuilderellaRoutes } from './dev-builderella.js'
import { registerDevT3LocalSessionRoutes } from './dev-t3-local-session.js'
import { registerDevThreadOrganizeRoutes } from './dev-thread-organize.js'
import { registerDevBuildRoutes } from './dev-builds.js'
import { devPauseNames, hydrateDevMachines } from './dev-machine-display.js'
import type { RouteDeps } from './types.js'

export const registerDevMachineRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerBuilderellaRoutes(app, deps)
  registerDevBuildRoutes(app, deps)
  registerDevThreadOrganizeRoutes(app, deps)
  registerDevT3LocalSessionRoutes(app, deps)
  app.get('/api/v1/executors/dev/features', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(DevFeaturesSchema.parse({ otherSessions: await isOtherCodingSessionsEnabled() }))
  })
  app.get('/api/v1/executors/dev/machines/t3-sessions', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(z.object({ executorId: z.string().uuid().optional() }).strict(), request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'no-store')
    const lists = await readT3SessionLists(deps.prisma, deps.encryptionKeyRing, actor, query.executorId)
    const parsed = T3SessionListsSchema.parse(await withT3OrganizeAccess(deps, actor, lists))
    const body = createApiResponse(parsed)
    const etag = `W/"t3l-${createHash('sha256').update(JSON.stringify(body)).digest('hex')}"`
    reply.header('ETag', etag)
    reply.header('Vary', 'Authorization')
    const rawIfNoneMatch = request.headers['if-none-match']
    const ifNoneMatch = Array.isArray(rawIfNoneMatch) ? rawIfNoneMatch.join(',') : (rawIfNoneMatch ?? '')
    if (ifNoneMatch.split(',').some(tag => tag.trim() === etag)) {
      return reply.code(304).send()
    }
    return body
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
    const result = await pauseComputer(deps, actor, params.id, body ?? null)
    if ('error' in result) return result.error === 'EXECUTOR_NOT_FOUND'
      ? sendApiError(reply, 404, result.error, 'Computer is unavailable.')
      : sendApiError(reply, 400, result.error, 'Choose a future time.')
    return 'resumed' in result ? reply.status(204).send() : createApiResponse(result)
  } })
}

export async function pauseComputer(deps: T3SessionDeps & { humanAuthority?: HumanAuthorityAdmission },
  actor: AuthorizedActionContext, executorId: string, body: DevPauseBody | null,
): Promise<DevPause | { resumed: true } | { error: 'EXECUTOR_NOT_FOUND' | 'PAUSE_DEADLINE_PASSED' }> {
  const outcome = await changeDevPause(deps.prisma, deps.encryptionKeyRing, actor, executorId, body)
  if (!outcome) return { error: 'EXECUTOR_NOT_FOUND' }
  if (outcome.error) return { error: outcome.error }
  if (outcome.resumed) return { resumed: true }
  await interruptPausedDevThreads(deps.prisma, executorId, linkedDevInterrupt(deps.prisma,
    createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)), deps.humanAuthority)
  const stamp = (await devPauseNames(deps, actor, [executorId])).get(executorId)
  return DevPauseSchema.parse({ ...outcome.pause,
    by: stamp?.at === outcome.pause.pausedAt ? stamp.by : null })
}
