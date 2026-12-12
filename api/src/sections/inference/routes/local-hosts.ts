import type { FastifyInstance } from 'fastify'
import { LocalInferenceHostSchema } from '@nessie/schemas'
import { verifyLocalInferenceEnvelope } from '@nessie/local-inference-host'

import {
  createApiResponse,
  parseRequest,
  sendAck,
  sendApiError,
} from '../../../platform/http.js'
import {
  LocalInferenceConsentDisplayRequestSchema,
  LocalInferenceGoodbyeRequestSchema,
  LocalInferenceHeartbeatRequestSchema,
} from '../contracts/local-inference.js'
import type { InferenceSectionDeps } from '../deps.js'
import {
  authorizeLocalInferenceDaemon,
  executorLocalInferenceDaemonStillAuthorized,
} from '../services/local-inference-daemon-auth.js'
import { authenticateLocalInferenceDaemonEnvelope } from '../services/local-inference-daemon-intake.js'
import { resourceControl } from '../services/local-inference-resource.js'

export type LocalInferenceHostRouteDeps = Pick<
  InferenceSectionDeps,
  'prisma' | 'requireActorContext' | 'requireUserActor'
>

/**
 * Local-inference host listing, consent display, heartbeat, and goodbye routes,
 * mounted under `/api/v1/inference`.
 */
export const registerLocalInferenceHostRoutes = (
  app: FastifyInstance,
  deps: LocalInferenceHostRouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/local/consent-display', { config: { public: true } }, async (request, reply) => {
    const parsed = parseRequest({ body: LocalInferenceConsentDisplayRequestSchema }, request, reply)
    if (!parsed) return reply
    const { body } = parsed

    const authorization = await authorizeLocalInferenceDaemon(prisma, body.envelope)
    const verified = authorization
      ? verifyLocalInferenceEnvelope({
          body: { challengeId: body.challengeId },
          envelope: body.envelope,
          machinePublicKey: authorization.machinePublicKey,
        })
      : { ok: false as const }
    if (
      !authorization
      || !verified.ok
      || body.envelope.purpose !== 'consent_display'
      || authorization.host.id !== body.envelope.hostId
    ) {
      sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Local host unavailable.')
      return reply
    }
    const challenge = await prisma.localInferenceChallenge.findFirst({
      where: {
        consumedAt: null,
        expiresAt: { gt: new Date() },
        hostId: authorization.host.id,
        id: body.challengeId,
        organizationId: authorization.host.organizationId,
        purpose: 'binding',
      },
      select: { bindingId: true },
    })
    if (!challenge?.bindingId) {
      sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Local host unavailable.')
      return reply
    }
    const [binding, host, organization] = await Promise.all([
      prisma.agentLocalInferenceBinding.findUnique({
        where: { id: challenge.bindingId },
        select: { agentId: true, modelName: true, preparedEditorUserId: true },
      }),
      prisma.localInferenceHost.findUnique({
        where: { id: authorization.host.id },
        select: { displayLabel: true },
      }),
      prisma.organization.findUnique({
        where: { id: authorization.host.organizationId },
        select: { externalOrgId: true },
      }),
    ])
    if (!binding || !host || !organization || !binding.preparedEditorUserId) {
      sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Local host unavailable.')
      return reply
    }
    const [agent, editor] = await Promise.all([
      prisma.agent.findUnique({ where: { id: binding.agentId }, select: { name: true } }),
      prisma.user.findUnique({
        where: { id: binding.preparedEditorUserId },
        select: { id: true, uoaSub: true },
      }),
    ])
    if (!agent || !editor) {
      sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Local host unavailable.')
      return reply
    }
    reply.header('Cache-Control', 'no-store')
    return createApiResponse({
      accountReference: editor.uoaSub ?? editor.id,
      agentLabel: agent.name,
      bindingId: challenge.bindingId,
      hostId: authorization.host.id,
      hostLabel: host.displayLabel,
      modelLabel: binding.modelName,
      organizationReference: organization.externalOrgId ?? authorization.host.organizationId,
    })
  })

  app.get('/local/hosts', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply

    const rows = await prisma.localInferenceHost.findMany({
      where: {
        custodianUserId: actor.actor.actorId,
        organizationId: actor.tenant.organizationId,
      },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select: {
        executorId: true,
        id: true,
        inferenceResourceId: true,
        inventory: true,
        inventoryObservedAt: true,
        lastSeenAt: true,
        pausedAt: true,
        revokedAt: true,
        transport: true,
      },
    })
    const resources = await prisma.localInferenceResource.findMany({
      where: {
        id: { in: rows.flatMap((host) => (host.inferenceResourceId ? [host.inferenceResourceId] : [])) },
      },
    })
    const byResource = new Map(resources.map((resource) => [resource.id, resourceControl(resource)]))
    const bindings = rows.length === 0
      ? []
      : await prisma.agentLocalInferenceBinding.findMany({
          where: {
            hostId: { in: rows.map((host) => host.id) },
            organizationId: actor.tenant.organizationId,
            status: { not: 'revoked' },
          },
          select: { hostId: true, status: true },
        })
    const statusPriority = {
      active: 4,
      consented_pending_activation: 3,
      needs_rebinding: 2,
      pending: 1,
    } as const
    const bindingStatus = new Map<string, keyof typeof statusPriority>()
    for (const binding of bindings) {
      if (binding.status === 'revoked') continue
      const current = bindingStatus.get(binding.hostId)
      if (!current || statusPriority[binding.status] > statusPriority[current]) {
        bindingStatus.set(binding.hostId, binding.status)
      }
    }
    const now = Date.now()
    const hosts = LocalInferenceHostSchema.array().parse(
      rows.map((host) => ({
        availability:
          host.revokedAt || host.pausedAt || !host.lastSeenAt || now - host.lastSeenAt.getTime() > 60_000
            ? 'offline'
            : 'online',
        canonicalSocket: null,
        executorId: host.executorId,
        id: host.id,
        lastSeenAt: host.lastSeenAt?.toISOString() ?? null,
        models: Array.isArray(host.inventory) ? host.inventory : [],
        paused: host.pausedAt !== null,
        ...(host.inferenceResourceId ? { resource: byResource.get(host.inferenceResourceId) } : {}),
        status: host.revokedAt ? 'revoked' : bindingStatus.get(host.id) ?? 'unconfigured',
        transport: host.transport,
      })),
    )
    return createApiResponse(hosts, {
      hasMore: false,
      nextCursor: null,
      prevCursor: null,
      total: hosts.length,
    })
  })

  app.post(
    '/local/daemon/heartbeat',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const parsed = parseRequest({ body: LocalInferenceHeartbeatRequestSchema }, request, reply)
      if (!parsed) return reply
      const { body } = parsed

      const authorization = await authorizeLocalInferenceDaemon(prisma, body.envelope)
      const host = authorization?.host
      const verified = authorization
        ? verifyLocalInferenceEnvelope({
            body: body.heartbeat,
            envelope: body.envelope,
            machinePublicKey: authorization.machinePublicKey,
          })
        : { ok: false as const }
      const sentAt = Date.parse(body.envelope.sentAt)
      const fresh = Number.isFinite(sentAt) && Math.abs(Date.now() - sentAt) <= 30_000
      if (
        !host
        || !authorization
        || !verified.ok
        || !fresh
        || body.envelope.purpose !== 'heartbeat'
        || BigInt(body.envelope.connectionEpoch) !== BigInt(host.connectionEpoch)
      ) {
        sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Local host unavailable.')
        return reply
      }
      const accepted = await prisma.$transaction(async (tx) => {
        if (!(await executorLocalInferenceDaemonStillAuthorized(tx, authorization))) return false
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(
            hashtextextended(${`local-inference-host:${host.id}:heartbeat`}::text, 0)
          )
        `
        const sequence = await tx.localInferenceHostSequence.findUnique({
          where: { hostId_purpose: { hostId: host.id, purpose: 'heartbeat' } },
          select: { lastSequence: true },
        })
        const next = BigInt(body.envelope.sequence)
        if (sequence && sequence.lastSequence >= next) return false
        await tx.localInferenceHostSequence.upsert({
          where: { hostId_purpose: { hostId: host.id, purpose: 'heartbeat' } },
          create: { hostId: host.id, lastSequence: next, purpose: 'heartbeat' },
          update: { lastSequence: next },
        })
        await tx.localInferenceHost.update({
          where: { id: host.id },
          data: {
            inventory: body.heartbeat.inventory,
            inventoryObservedAt: new Date(),
            lastSeenAt: new Date(),
            ...(body.heartbeat.paused ? { pausedAt: new Date() } : {}),
          },
        })
        return true
      })
      if (!accepted) {
        sendApiError(reply, 409, 'LOCAL_HOST_REPLAY', 'Local host message was already processed.')
        return reply
      }
      return createApiResponse({ serverTime: new Date().toISOString() })
    },
  )

  app.post('/local/daemon/goodbye', { config: { public: true } }, async (request, reply) => {
    const parsed = parseRequest({ body: LocalInferenceGoodbyeRequestSchema }, request, reply)
    if (!parsed) return reply
    const { body } = parsed

    const daemon = await authenticateLocalInferenceDaemonEnvelope(prisma, {
      body: body.goodbye,
      envelope: body.envelope,
      purpose: 'goodbye',
    })
    if (!daemon) {
      sendApiError(reply, 404, 'LOCAL_HOST_UNAVAILABLE', 'Local host unavailable.')
      return reply
    }
    const disconnected = await prisma.$transaction(async (tx) => {
      if (!(await daemon.stillAuthorized(tx))) return false
      const updated = await tx.localInferenceHost.updateMany({
        where: {
          connectionEpoch: Number(body.envelope.connectionEpoch),
          id: daemon.hostId,
          revokedAt: null,
        },
        data: { lastSeenAt: null },
      })
      return updated.count === 1
    })
    if (!disconnected) {
      sendApiError(reply, 409, 'LOCAL_HOST_FENCED', 'Local host is no longer current.')
      return reply
    }
    return sendAck(reply)
  })
}
