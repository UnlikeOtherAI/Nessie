import { registerKelpieHostRoutes } from './kelpie-host.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { KelpieAccountDeviceSchema, KelpieJobSchema, KelpieJobSummarySchema } from '@nessie/schemas'
import { canUserReadRunDerivedRecord, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import { KelpieError, listKelpieDevices, readKelpieJob, readKelpieJobRecord, resolveKelpieOwner,
  revokeKelpieDevice, allowKelpieDevice, cancelKelpieJob, resolveKelpieAccess,
  type KelpieTerminalHook } from '@nessie/runtime/kelpie'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { attachKelpieSocket } from '../services/kelpie-socket.js'
import { authorizeKelpieDispatch, type KelpieToolPolicyGate } from '../services/kelpie-dispatch.js'
import type { RouteDeps } from './types.js'

const DeviceParamsSchema = z.object({ deviceId: z.string().uuid() }).strict()
const JobParamsSchema = z.object({ jobId: z.string().uuid() }).strict()
const JobListQuerySchema = z.object({ threadId: z.string().uuid().optional() }).strict()
const sendKelpieError = (reply: Parameters<typeof sendApiError>[0], error: unknown): boolean => {
  if (!(error instanceof KelpieError)) return false
  sendApiError(reply, error.statusCode, error.code, error.message)
  return true
}
export const registerKelpieRoutes = (app: FastifyInstance, deps: RouteDeps,
  onTerminal: KelpieTerminalHook, policyAllows: KelpieToolPolicyGate,
  entitlementOverrides: ResolveLiveEntitlementsDeps = {}): void => {
  const entitlementDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...entitlementOverrides }
  registerKelpieHostRoutes(app, deps, entitlementDeps)
  const MAX_AUTH_SOCKETS = 256
  const MAX_PENDING_SOCKETS = 128
  const MAX_PENDING_PER_IP = 32
  const sockets = new Set<Parameters<typeof attachKelpieSocket>[0]>()
  const pendingSockets = new Set<Parameters<typeof attachKelpieSocket>[0]>()
  const pendingByIp = new Map<string, number>()
  const releasePending = (socket: Parameters<typeof attachKelpieSocket>[0], ip: string): void => {
    if (!pendingSockets.delete(socket)) return
    const remaining = (pendingByIp.get(ip) ?? 1) - 1
    if (remaining <= 0) pendingByIp.delete(ip)
    else pendingByIp.set(ip, remaining)
  }
  app.get('/api/kelpie/connect', { websocket: true, config: { public: true } }, (socket, request) => {
    const ip = request.ip || 'unknown'
    const pendingForIp = pendingByIp.get(ip) ?? 0
    if (
      request.url.includes('?')
      || !process.env.KELPIE_CONNECT_RESOURCE?.trim()
      || pendingSockets.size >= MAX_PENDING_SOCKETS
      || pendingForIp >= MAX_PENDING_PER_IP
      || sockets.size >= MAX_AUTH_SOCKETS
    ) {
      socket.close(1008, 'Kelpie connection unavailable.'); return
    }
    pendingSockets.add(socket)
    pendingByIp.set(ip, pendingForIp + 1)
    socket.on('close', () => {
      releasePending(socket, ip)
      sockets.delete(socket)
    })
    attachKelpieSocket(socket, {
      prisma: deps.prisma,
      encryptionKeyRing: deps.encryptionKeyRing,
      onTerminal,
      onAuthenticated: () => {
        releasePending(socket, ip)
        if (sockets.size >= MAX_AUTH_SOCKETS) return false
        sockets.add(socket)
        return true
      },
      authorizeDispatch: jobId => authorizeKelpieDispatch(deps.prisma, jobId, policyAllows, entitlementDeps),
    })
  })
  app.addHook('onClose', async () => {
    for (const socket of pendingSockets) socket.close(1001, 'Server restarting.')
    for (const socket of sockets) socket.close(1001, 'Server restarting.')
  })
  app.get('/api/v1/integrations/kelpie/devices', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    try {
      const owner = await resolveKelpieOwner(deps.prisma, actor, entitlementDeps)
      return createApiResponse(KelpieAccountDeviceSchema.array().parse(await listKelpieDevices(deps.prisma, owner)))
    } catch (error) { if (sendKelpieError(reply, error)) return reply; throw error }
  })
  for (const action of ['revoke', 'allow'] as const) app.post(`/api/v1/integrations/kelpie/devices/:deviceId/${action}`,
    async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(DeviceParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const owner = await resolveKelpieOwner(deps.prisma, actor, entitlementDeps)
      await (action === 'revoke' ? revokeKelpieDevice : allowKelpieDevice)(deps.prisma, owner, params.deviceId)
      return createApiResponse({ revoked: action === 'revoke' })
    } catch (error) { if (sendKelpieError(reply, error)) return reply; throw error }
  })
  app.get('/api/v1/integrations/kelpie/jobs', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(JobListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      const access = await resolveKelpieAccess(deps.prisma, actor, entitlementDeps)
      const rows = await deps.prisma.kelpieJob.findMany({
        where: { ownerIssuer: access.owner.issuer, ownerSubject: access.owner.subject,
          requesterUserId: access.requesterUserId, teamId: actor.tenant.teamId!,
          ...(query.threadId ? { threadId: query.threadId } : {}) },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 20,
        select: { id: true, deviceId: true, threadId: true, runId: true, operation: true,
          status: true, createdAt: true, finishedAt: true, cancelRequestedAt: true },
      })
      const visible = []
      for (const row of rows) {
        if (!await canUserReadRunDerivedRecord(deps.prisma, { organizationId: actor.tenant.organizationId,
          runId: row.runId, userId: access.requesterUserId, uoaIdentity: actor.actionContext.uoaIdentity,
          liveEntitlements: access.entitlements })) continue
        visible.push(KelpieJobSummarySchema.parse({ id: row.id, deviceId: row.deviceId, threadId: row.threadId,
          operation: row.operation, state: row.status, createdAt: row.createdAt.toISOString(),
          finishedAt: row.finishedAt?.toISOString() ?? null, cancelling: row.cancelRequestedAt !== null }))
      }
      return createApiResponse(visible)
    } catch (error) { if (sendKelpieError(reply, error)) return reply; throw error }
  })
  for (const method of ['get', 'delete'] as const) app[method]('/api/v1/integrations/kelpie/jobs/:jobId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(JobParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const access = await resolveKelpieAccess(deps.prisma, actor, entitlementDeps)
      const scope = { owner: access.owner, teamId: actor.tenant.teamId!, jobId: params.jobId }
      const row = await readKelpieJobRecord(deps.prisma, scope)
      if (row.requester_user_id !== access.requesterUserId
        || !await canUserReadRunDerivedRecord(deps.prisma, { organizationId: actor.tenant.organizationId,
          runId: row.run_id, userId: access.requesterUserId, uoaIdentity: actor.actionContext.uoaIdentity,
          liveEntitlements: access.entitlements })) {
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
