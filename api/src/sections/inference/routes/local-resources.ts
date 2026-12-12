import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  LocalInferenceResourceAttachmentSchema,
  LocalInferenceSignedEnvelopeSchema,
  LocalInferenceTerminationSchema,
} from '@nessie/schemas'
import { settleLocalInferenceAttemptAdmission } from '@nessie/runtime'

import {
  createApiResponse,
  parseRequest,
  sendAck,
  sendApiError,
  UuidSchema,
} from '../../../platform/http.js'
import type { InferenceSectionDeps } from '../deps.js'
import { authenticateLocalInferenceDaemonEnvelope } from '../services/local-inference-daemon-intake.js'
import {
  attachLocalInferenceResource,
  setLocalInferenceResourceCapacity,
} from '../services/local-inference-resource.js'

export type LocalInferenceResourceRouteDeps = Pick<
  InferenceSectionDeps,
  'prisma' | 'requireActorContext' | 'requireUserActor'
>

const HostIdParamsSchema = z.object({ hostId: UuidSchema })
const CapacityBodySchema = z.object({ capacity: z.number().int().min(1).max(16) }).strict()

const ResourceBodySchema = z.object({
  envelope: LocalInferenceSignedEnvelopeSchema,
  resource: z.object({
    action: z.enum(['pause', 'resume']).optional(),
    attachment: LocalInferenceResourceAttachmentSchema,
    controlRevision: z.number().int().nonnegative(),
    healthReason: z.enum(['termination_uncertain']).nullable(),
    paused: z.boolean(),
  }).strict(),
}).strict()

const TerminationBodySchema = z.object({
  envelope: LocalInferenceSignedEnvelopeSchema,
  termination: LocalInferenceTerminationSchema,
}).strict()

/**
 * Local-inference resource attachment, capacity, and termination settlement
 * routes, mounted under `/api/v1/inference`.
 */
export const registerLocalInferenceResourceRoutes = (
  app: FastifyInstance,
  deps: LocalInferenceResourceRouteDeps,
): void => {
  app.post('/local/hosts/:hostId/capacity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply

    const parsed = parseRequest(
      { body: CapacityBodySchema, params: HostIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    const updated = await deps.prisma.$transaction((tx) => setLocalInferenceResourceCapacity(tx, {
      capacity: parsed.body.capacity,
      custodianUserId: actor.actor.actorId,
      hostId: parsed.params.hostId,
      organizationId: actor.tenant.organizationId,
    }))
    if (!updated) {
      sendApiError(reply, 404, 'NOT_FOUND', 'An enrolled local resource owned by you was not found.')
      return reply
    }
    return sendAck(reply)
  })

  app.post(
    '/local/daemon/resource',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const parsed = parseRequest({ body: ResourceBodySchema }, request, reply)
      if (!parsed) return reply
      const { body } = parsed

      const daemon = await authenticateLocalInferenceDaemonEnvelope(deps.prisma, {
        body: body.resource,
        envelope: body.envelope,
        purpose: 'resource',
      })
      const resource = daemon && await deps.prisma.$transaction(async (tx) => {
        if (!(await daemon.stillAuthorized(tx))) return null
        return attachLocalInferenceResource(tx, {
          ...body.resource,
          host: daemon.authorization.host,
        })
      })
      if (!resource) {
        sendApiError(
          reply,
          409,
          'LOCAL_RESOURCE_UNAVAILABLE',
          'The local inference resource needs enrollment or repair.',
        )
        return reply
      }
      return createApiResponse(resource)
    },
  )

  app.post(
    '/local/daemon/attempts/termination',
    { config: { public: true, rateLimitBucket: 'executorDaemonSessionIp' } },
    async (request, reply) => {
      const parsed = parseRequest({ body: TerminationBodySchema }, request, reply)
      if (!parsed) return reply
      const { body } = parsed

      const daemon = await authenticateLocalInferenceDaemonEnvelope(deps.prisma, {
        body: body.termination,
        envelope: body.envelope,
        purpose: 'termination',
      })
      const settled = daemon && await deps.prisma.$transaction(async (tx) => {
        if (!(await daemon.stillAuthorized(tx))) return false
        const host = await tx.localInferenceHost.findFirst({
          where: { id: daemon.hostId, inferenceResourceId: body.termination.resourceId },
          select: { id: true },
        })
        if (!host) return false
        return settleLocalInferenceAttemptAdmission(tx, body.termination)
      })
      if (!settled) {
        sendApiError(
          reply,
          409,
          'LOCAL_RESOURCE_FENCED',
          'The local inference admission is no longer current.',
        )
        return reply
      }
      return sendAck(reply)
    },
  )
}
