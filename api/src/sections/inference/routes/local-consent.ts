import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { assertAgentEditAuthority } from '@nessie/team-admin'

import {
  createApiResponse,
  parseRequest,
  sendAck,
  sendApiError,
  UuidSchema,
} from '../../../platform/http.js'
import {
  ConfirmLocalInferenceBindingBodySchema,
  LocalInferenceBindingStatusResponseSchema,
  PrepareLocalInferenceBindingBodySchema,
} from '../contracts/local-inference.js'
import type { InferenceSectionDeps } from '../deps.js'
import {
  confirmLocalInferenceBinding,
  LocalInferenceBindingError,
  prepareLocalInferenceBinding,
} from '../services/local-inference-bindings.js'
import { controlLocalInferenceResource } from '../services/local-inference-resource.js'

export type LocalInferenceConsentRouteDeps = Pick<
  InferenceSectionDeps,
  'prisma' | 'requireActorContext' | 'requireUserActor'
>

const HostIdParamsSchema = z.object({ hostId: UuidSchema })
const AgentIdParamsSchema = z.object({ agentId: UuidSchema })
const BindingStatusParamsSchema = AgentIdParamsSchema.extend({ bindingId: UuidSchema })

const sendBindingError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof LocalInferenceBindingError)) return false
  const status = error.code === 'NOT_FOUND'
    ? 404
    : error.code === 'ENTITLEMENT_UNAVAILABLE'
      ? 503
      : error.code.endsWith('CONFLICT') || error.code === 'CHALLENGE_INVALID'
        ? 409
        : 403
  sendApiError(reply, status, error.code, error.message)
  return true
}

/**
 * Local-inference agent binding preparation, signed machine consent, and
 * custodian host lifecycle actions, mounted under `/api/v1/inference`.
 */
export const registerLocalInferenceConsentRoutes = (
  app: FastifyInstance,
  deps: LocalInferenceConsentRouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  app.post('/local/agents/:agentId/prepare', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply

    const parsed = parseRequest(
      { body: PrepareLocalInferenceBindingBodySchema, params: AgentIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    const agent = await prisma.agent.findFirst({
      where: {
        deletedAt: null,
        id: parsed.params.agentId,
        organizationId: actor.tenant.organizationId,
      },
      select: { id: true, organizationId: true, ownerUserId: true, systemManaged: true, visibility: true },
    })
    if (!agent) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Agent not found.')
      return reply
    }
    try {
      await assertAgentEditAuthority(prisma, {
        organizationId: actor.tenant.organizationId,
        uoaIdentity: actor.actionContext.uoaIdentity,
        userId: actor.actor.actorId,
      }, agent)
      const prepared = await prepareLocalInferenceBinding(prisma, {
        agentId: agent.id,
        ...(actor.actionContext.uoaIdentity
          ? {
              editorUoaIdentity: {
                subject: actor.actionContext.uoaIdentity.subject,
                tokenVersion: actor.actionContext.uoaIdentity.tokenVersion,
              },
            }
          : {}),
        editorUserId: actor.actor.actorId,
        hostId: parsed.body.hostId,
        manifestDigest: parsed.body.manifestDigest,
        modelName: parsed.body.modelName,
        organizationId: actor.tenant.organizationId,
      })
      reply.header('Cache-Control', 'no-store')
      return createApiResponse({
        bindingId: prepared.bindingId,
        challengeId: prepared.challengeId,
        expiresAt: prepared.expiresAt.toISOString(),
      })
    } catch (error) {
      if (sendBindingError(reply, error)) return reply
      throw error
    }
  })

  app.post('/local/agents/:agentId/confirm', { config: { public: true } }, async (request, reply) => {
    const parsed = parseRequest(
      { body: ConfirmLocalInferenceBindingBodySchema, params: AgentIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      reply.header('Cache-Control', 'no-store')
      return createApiResponse(await confirmLocalInferenceBinding(prisma, {
        agentId: parsed.params.agentId,
        challengeId: parsed.body.challengeId,
        signature: parsed.body.signature,
      }))
    } catch (error) {
      if (sendBindingError(reply, error)) return reply
      throw error
    }
  })

  app.get('/local/agents/:agentId/bindings/:bindingId/status', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply

    const parsed = parseRequest({ params: BindingStatusParamsSchema }, request, reply)
    if (!parsed) return reply

    const agent = await prisma.agent.findFirst({
      where: {
        deletedAt: null,
        id: parsed.params.agentId,
        organizationId: actor.tenant.organizationId,
      },
      select: { id: true, organizationId: true, ownerUserId: true, systemManaged: true, visibility: true },
    })
    if (!agent) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Agent not found.')
      return reply
    }
    try {
      await assertAgentEditAuthority(prisma, {
        organizationId: actor.tenant.organizationId,
        uoaIdentity: actor.actionContext.uoaIdentity,
        userId: actor.actor.actorId,
      }, agent)
    } catch {
      sendApiError(reply, 403, 'FORBIDDEN', 'You cannot edit this agent.')
      return reply
    }
    const binding = await prisma.agentLocalInferenceBinding.findFirst({
      where: {
        agentId: agent.id,
        id: parsed.params.bindingId,
        organizationId: actor.tenant.organizationId,
      },
      select: { id: true, status: true },
    })
    if (!binding) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Local model approval not found.')
      return reply
    }
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(LocalInferenceBindingStatusResponseSchema.parse({
      bindingId: binding.id,
      status: binding.status,
    }))
  })

  app.post('/local/hosts/:hostId/confirm', async (request, reply) => {
    const parsed = parseRequest(
      { body: ConfirmLocalInferenceBindingBodySchema, params: HostIdParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply

    try {
      return createApiResponse(await confirmLocalInferenceBinding(prisma, {
        challengeId: parsed.body.challengeId,
        hostId: parsed.params.hostId,
        signature: parsed.body.signature,
      }))
    } catch (error) {
      if (sendBindingError(reply, error)) return reply
      throw error
    }
  })

  for (const action of ['pause', 'resume', 'revoke'] as const) {
    app.post(`/local/hosts/:hostId/${action}`, async (request, reply) => {
      const actor = requireActorContext(request, reply)
      if (!actor || !requireUserActor(actor, reply)) return reply

      const parsed = parseRequest({ params: HostIdParamsSchema }, request, reply)
      if (!parsed) return reply

      if (action !== 'revoke') {
        const updated = await prisma.$transaction((tx) => controlLocalInferenceResource(tx, {
          action,
          custodianUserId: actor.actor.actorId,
          hostId: parsed.params.hostId,
          organizationId: actor.tenant.organizationId,
        }))
        if (!updated) {
          sendApiError(reply, 404, 'NOT_FOUND', 'Local host not found.')
          return reply
        }
        return sendAck(reply)
      }

      const updated = await prisma.localInferenceHost.updateMany({
        where: {
          custodianUserId: actor.actor.actorId,
          id: parsed.params.hostId,
          organizationId: actor.tenant.organizationId,
        },
        data: { authorizationRevision: { increment: 1 }, revokedAt: new Date() },
      })
      if (updated.count === 0) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Local host not found.')
        return reply
      }
      await prisma.agentLocalInferenceBinding.updateMany({
        where: {
          hostId: parsed.params.hostId,
          status: { in: ['active', 'consented_pending_activation', 'pending'] },
        },
        data: { reason: 'host_revoked', status: 'revoked' },
      })
      return sendAck(reply)
    })
  }
}
