import { createMcpSecretResolver, linkedDevInterrupt } from '@nessie/mcp-manage'
import { interruptPausedDevThreads, changeDevPause, devMachineSettings, readDevMachines, readT3Computers } from '@nessie/executor-manage'
import { DevPauseBodySchema, DevPauseSchema, DevMachinesResponseSchema, DevMachineSettingsSchema,
  DevMachineSettingsUpdateSchema, T3ComputersSchema } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { devPauseNames, hydrateDevMachines } from './dev-machine-display.js'
import type { RouteDeps } from './types.js'

export const registerDevMachineRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/dev/machines/t3-connect', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    const computers = await readT3Computers(deps.prisma, deps.encryptionKeyRing, actor)
    return createApiResponse(T3ComputersSchema.parse(computers))
  })
  app.get('/api/dev/machines', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    const machines = await readDevMachines(deps.prisma, deps.encryptionKeyRing, actor)
    return createApiResponse(DevMachinesResponseSchema.parse({
      machines: await hydrateDevMachines(deps, actor, machines),
    }))
  })
  app.route({ method: ['GET', 'PUT'], url: '/api/executors/:id/dev-settings', handler: async (request, reply) => {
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
  app.route({ method: ['POST', 'DELETE'], url: '/api/executors/:id/dev-pause', handler: async (request, reply) => {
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
