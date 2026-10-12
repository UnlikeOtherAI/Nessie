import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { agentWorkingInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { assertAgentEditAuthority } from '@nessie/team-admin'

import {
  ConfirmLocalInferenceBindingBodySchema,
  LocalInferenceBindingStatusResponseSchema,
  PrepareLocalInferenceBindingBodySchema,
} from '../contracts/local-inference.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  confirmLocalInferenceBinding,
  LocalInferenceBindingError,
  prepareLocalInferenceBinding,
} from '../services/local-inference-bindings.js'
import type { RouteDeps } from './types.js'
import { controlLocalInferenceResource } from '../services/local-inference-resource.js'

const HostIdParamsSchema = z.object({ hostId: z.string().uuid() })
const AgentIdParamsSchema = z.object({ agentId: z.string().uuid() })
const BindingStatusParamsSchema = AgentIdParamsSchema.extend({ bindingId: z.string().uuid() })

const sendBindingError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof LocalInferenceBindingError)) return false
  const status = error.code === 'NOT_FOUND' ? 404
    : error.code === 'ENTITLEMENT_UNAVAILABLE' ? 503
      : error.code.endsWith('CONFLICT') || error.code === 'CHALLENGE_INVALID' ? 409
        : 403
  sendApiError(reply, status, error.code, error.message)
  return true
}

/** Browser preparation and signed native consent, with Save deliberately absent. */
export const registerLocalInferenceConsentRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  // The agent is found inside the team the person stands in, before its edit
  // authority is asked: another team's agent is not found, exactly as a
  // missing one (docs/standards/team-model.md → "The team is the data boundary").
  const loadAgent = (actor: AuthorizedActionContext, agentId: string) => prisma.agent.findFirst({
    where: {
      id: agentId,
      organizationId: actor.tenant.organizationId,
      deletedAt: null,
      AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actor.tenant))],
    },
    select: { id: true, organizationId: true, ownerUserId: true, systemManaged: true, visibility: true },
  })
  type LoadedAgent = NonNullable<Awaited<ReturnType<typeof loadAgent>>>

  // A built-in is one shared row nobody edits, but each person may choose the
  // model their own copy runs on; the service binds that choice to the caller.
  // Any other agent's local lane is part of its configuration.
  const assertMayChooseLocalModel = async (actor: AuthorizedActionContext, agent: LoadedAgent) => {
    if (agent.systemManaged) return
    await assertAgentEditAuthority(prisma, {
      organizationId: actor.tenant.organizationId,
      uoaIdentity: actor.actionContext.uoaIdentity,
      userId: actor.actor.actorId,
    }, agent)
  }

  app.post('/api/agents/:agentId/local-inference/prepare', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(AgentIdParamsSchema, request.params, reply, 'params')
    const body = parseInput(PrepareLocalInferenceBindingBodySchema, request.body, reply)
    if (!params || !body) return reply
    const agent = await loadAgent(actor, params.agentId)
    if (!agent) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Agent not found.')
      return reply
    }
    try {
      await assertMayChooseLocalModel(actor, agent)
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
        hostId: body.hostId,
        manifestDigest: body.manifestDigest,
        modelName: body.modelName,
        organizationId: actor.tenant.organizationId,
        selectedTeamId: selectedTeamIdOf(actor.tenant),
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

  // The signed machine consent is addressed to the exact agent, not merely the
  // host. The server derives the host solely from the prepared one-use
  // challenge and Save remains the only activation commit.
  app.post('/api/agents/:agentId/local-inference/confirm', { config: { public: true } }, async (request, reply) => {
    const params = parseInput(AgentIdParamsSchema, request.params, reply, 'params')
    const body = parseInput(ConfirmLocalInferenceBindingBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      reply.header('Cache-Control', 'no-store')
      return createApiResponse(await confirmLocalInferenceBinding(prisma, {
        agentId: params.agentId,
        challengeId: body.challengeId,
        signature: body.signature,
      }))
    } catch (error) {
      if (sendBindingError(reply, error)) return reply
      throw error
    }
  })

  // The executor confirms out of band. The Designer is allowed to select the
  // resulting binding only after this owner-authorized read observes the exact
  // server transition; a local button or copied command output cannot do it.
  app.get('/api/agents/:agentId/local-inference/bindings/:bindingId/status', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(BindingStatusParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const agent = await loadAgent(actor, params.agentId)
    if (!agent) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Agent not found.')
      return reply
    }
    try {
      await assertMayChooseLocalModel(actor, agent)
    } catch {
      sendApiError(reply, 403, 'FORBIDDEN', 'You cannot edit this agent.')
      return reply
    }
    const binding = await prisma.agentLocalInferenceBinding.findFirst({
      where: {
        agentId: agent.id,
        id: params.bindingId,
        organizationId: actor.tenant.organizationId,
        // Somebody else's private choice on the same built-in is not found.
        scopeUserId: agent.systemManaged ? actor.actor.actorId : '',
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

  // Compatibility for the headless executor command. It is equally
  // machine-signed and cannot activate a lane; new direct Desktop code uses
  // the canonical agent path above.
  app.post('/api/local-inference/hosts/:hostId/confirm', { config: { public: true } }, async (request, reply) => {
    const params = parseInput(HostIdParamsSchema, request.params, reply, 'params')
    const body = parseInput(ConfirmLocalInferenceBindingBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      reply.header('Cache-Control', 'no-store')
      return createApiResponse(await confirmLocalInferenceBinding(prisma, {
        challengeId: body.challengeId,
        hostId: params.hostId,
        signature: body.signature,
      }))
    } catch (error) {
      if (sendBindingError(reply, error)) return reply
      throw error
    }
  })

  for (const action of ['pause', 'resume', 'revoke'] as const) {
    app.post(`/api/local-inference/hosts/:hostId/${action}`, async (request, reply) => {
      const actor = requireActorContext(request, reply)
      if (!actor || !requireUserActor(actor, reply)) return reply
      const params = parseInput(HostIdParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      if (action !== 'revoke') {
        const updated = await prisma.$transaction((tx) => controlLocalInferenceResource(tx, {
          action, custodianUserId: actor.actor.actorId,
          hostId: params.hostId, organizationId: actor.tenant.organizationId,
        }))
        if (!updated) { sendApiError(reply, 404, 'NOT_FOUND', 'Local host not found.'); return reply }
        return createApiResponse({ ok: true })
      }
      const where = {
        custodianUserId: actor.actor.actorId,
        id: params.hostId,
        organizationId: actor.tenant.organizationId,
      }
      const data = { authorizationRevision: { increment: 1 }, revokedAt: new Date() }
      const updated = await prisma.localInferenceHost.updateMany({ where, data })
      if (updated.count === 0) {
        sendApiError(reply, 404, 'NOT_FOUND', 'Local host not found.')
        return reply
      }
      if (action === 'revoke') {
        await prisma.agentLocalInferenceBinding.updateMany({
          where: { hostId: params.hostId, status: { in: ['active', 'consented_pending_activation', 'pending'] } },
          data: { reason: 'host_revoked', status: 'revoked' },
        })
      }
      return createApiResponse({ ok: true })
    })
  }
}
