import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { KelpieAccountDeviceSchema, KelpieJobSchema } from '@nessie/schemas'
import { canUserReadRunDerivedRecord } from '@nessie/runtime'
import { KelpieError, listKelpieDevices, readKelpieJob, readKelpieJobRecord, resolveKelpieOwner,
  revokeKelpieDevice, cancelKelpieJob, type KelpieTerminalHook } from '@nessie/runtime/kelpie'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { attachKelpieSocket } from '../services/kelpie-socket.js'
import { authorizeKelpieDispatch, type KelpieToolPolicyGate } from '../services/kelpie-dispatch.js'
import type { RouteDeps } from './types.js'

const DeviceParamsSchema = z.object({ deviceId: z.string().uuid() }).strict()
const JobParamsSchema = z.object({ jobId: z.string().uuid() }).strict()
const sendKelpieError = (reply: Parameters<typeof sendApiError>[0], error: unknown): boolean => {
  if (!(error instanceof KelpieError)) return false
  sendApiError(reply, error.statusCode, error.code, error.message)
  return true
}
export const registerKelpieRoutes = (app: FastifyInstance, deps: RouteDeps,
  onTerminal: KelpieTerminalHook, policyAllows: KelpieToolPolicyGate): void => {
  const sockets = new Set<Parameters<typeof attachKelpieSocket>[0]>()
  app.get('/api/kelpie/connect', { websocket: true, config: { public: true } }, (socket, request) => {
    if (request.url.includes('?') || !process.env.KELPIE_CONNECT_RESOURCE?.trim() || sockets.size >= 256) {
      socket.close(1008, 'Kelpie connection unavailable.'); return
    }
    sockets.add(socket)
    socket.on('close', () => sockets.delete(socket))
    attachKelpieSocket(socket, { prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing, onTerminal,
      authorizeDispatch: jobId => authorizeKelpieDispatch(deps.prisma, jobId, policyAllows) })
  })
  app.addHook('onClose', async () => { for (const socket of sockets) socket.close(1001, 'Server restarting.') })
  app.get('/api/kelpie/devices', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    try {
      const owner = await resolveKelpieOwner(deps.prisma, actor)
      return createApiResponse(KelpieAccountDeviceSchema.array().parse(await listKelpieDevices(deps.prisma, owner)))
    } catch (error) { if (sendKelpieError(reply, error)) return reply; throw error }
  })
  app.post('/api/kelpie/devices/:deviceId/revoke', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(DeviceParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const owner = await resolveKelpieOwner(deps.prisma, actor)
      await revokeKelpieDevice(deps.prisma, owner, params.deviceId)
      return createApiResponse({ revoked: true })
    } catch (error) { if (sendKelpieError(reply, error)) return reply; throw error }
  })
  for (const method of ['get', 'delete'] as const) app[method]('/api/kelpie/jobs/:jobId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(JobParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const owner = await resolveKelpieOwner(deps.prisma, actor)
      const scope = { owner, teamId: actor.tenant.teamId!, jobId: params.jobId }
      const row = await readKelpieJobRecord(deps.prisma, scope)
      if (!await canUserReadRunDerivedRecord(deps.prisma, { organizationId: actor.tenant.organizationId,
        runId: row.run_id, userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity })) {
        throw new KelpieError('KELPIE_NOT_FOUND', 404, 'Kelpie resource not found.')
      }
      if (method === 'delete') {
        await cancelKelpieJob(deps.prisma, scope)
        return createApiResponse({ cancelling: true })
      }
      return createApiResponse(KelpieJobSchema.parse(await readKelpieJob(deps.prisma, deps.encryptionKeyRing, scope)))
    } catch (error) { if (sendKelpieError(reply, error)) return reply; throw error }
  })
}
