import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { agentWorkingInTeamWhere, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { assertAgentEditAuthority } from '@nessie/team-admin'

import { PrepareLocalInferenceBindingBodySchema } from '../contracts/local-inference.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  LocalInferenceBindingError,
  prepareLocalInferenceBinding,
} from '../services/local-inference-bindings.js'
import type { RouteDeps } from './types.js'
import { controlLocalInferenceResource } from '../services/local-inference-resource.js'
import { mutateOwnedLocalInferenceHost } from '../services/local-inference-host-mutation.js'
import { enterModelContext, LocalModelContextError, LOCAL_MODEL_CONTEXT_MAX }
  from '../services/local-inference-model-context.js'

const HostIdParamsSchema = z.object({ hostId: z.string().uuid() })
const ModelContextBodySchema = z.object({
  modelName: z.string().trim().min(1).max(200),
  contextTokens: z.number().int().positive().max(LOCAL_MODEL_CONTEXT_MAX),
}).strict()
const AgentIdParamsSchema = z.object({ agentId: z.string().uuid() })

const sendBindingError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof LocalInferenceBindingError)) return false
  const status = error.code === 'NOT_FOUND' ? 404
    : error.code === 'ENTITLEMENT_UNAVAILABLE' ? 503
      : error.code.endsWith('CONFLICT') || error.code === 'CONTEXT_REQUIRED' ? 409
        : 403
  sendApiError(reply, status, error.code, error.message)
  return true
}

/** Preparing a local model for Save, and the custodian's host controls. */
export const registerLocalInferenceBindingRoutes = (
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
      deletedAt: null,
      OR: [{ organizationId: actor.tenant.organizationId,
        AND: [agentWorkingInTeamWhere(selectedTeamIdOf(actor.tenant))] },
      { organizationId: null, systemManaged: true, OR: [{ agentKind: 'personal_assistant' },
        { agentKind: 'shared', systemSlug: 'agent-designer' }] }],
    },
    select: { id: true, organizationId: true, ownerUserId: true, systemManaged: true, visibility: true },
  })
  type LoadedAgent = NonNullable<Awaited<ReturnType<typeof loadAgent>>>

  // A built-in is one shared row nobody edits, but each person may choose the
  // model their own copy runs on; the service binds that choice to the caller.
  // Any other agent's local lane is part of its configuration.
  const assertMayChooseLocalModel = async (actor: AuthorizedActionContext, agent: LoadedAgent) => {
    if (agent.systemManaged) return
    const teamId = selectedTeamIdOf(actor.tenant)
    const prepared = teamId ? await deps.humanAuthority?.prepare({
      organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId,
      uoaIdentity: actor.actionContext.uoaIdentity,
    }) : undefined
    if (prepared?.decision.status === 'unavailable') throw new LocalInferenceBindingError('ENTITLEMENT_UNAVAILABLE',
      'The original editor authority could not be verified.')
    await assertAgentEditAuthority(prisma, {
      organizationId: actor.tenant.organizationId,
      uoaIdentity: actor.actionContext.uoaIdentity,
      userId: actor.actor.actorId,
    }, agent, prepared ? prepared.decision.status === 'allowed' ? prepared.decision.entitlements
      : { kind: 'denied' } : undefined)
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
        agentId: agent.id, config: deps.config,
        ...(actor.actionContext.uoaIdentity
          ? {
            editorUoaIdentity: actor.actionContext.uoaIdentity,
          }
          : {}),
        editorUserId: actor.actor.actorId,
        hostId: body.hostId,
        manifestDigest: body.manifestDigest,
        modelName: body.modelName,
        organizationId: actor.tenant.organizationId,
        selectedTeamId: selectedTeamIdOf(actor.tenant),
      }, { humanAuthority: deps.humanAuthority })
      reply.header('Cache-Control', 'no-store')
      return createApiResponse({ bindingId: prepared.bindingId })
    } catch (error) {
      if (sendBindingError(reply, error)) return reply
      throw error
    }
  })

  // The owner fills in a model's context window when the computer's provider reports none.
  app.put('/api/local-inference/hosts/:hostId/model-context', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(HostIdParamsSchema, request.params, reply, 'params')
    const body = parseInput(ModelContextBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      await mutateOwnedLocalInferenceHost(prisma, actor, params.hostId, deps.humanAuthority,
        tx => enterModelContext(tx, { organizationId: actor.tenant.organizationId,
          custodianUserId: actor.actor.actorId, hostId: params.hostId, ...body }))
    } catch (error) {
      if (sendBindingError(reply, error)) return reply
      if (!(error instanceof LocalModelContextError)) throw error
      sendApiError(reply, error.code === 'NOT_FOUND' ? 404 : 409, error.code, error.message)
      return reply
    }
    return createApiResponse({ ok: true })
  })

  for (const action of ['pause', 'resume', 'revoke'] as const) {
    app.post(`/api/local-inference/hosts/:hostId/${action}`, async (request, reply) => {
      const actor = requireActorContext(request, reply)
      if (!actor || !requireUserActor(actor, reply)) return reply
      const params = parseInput(HostIdParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      try {
        const updated = await mutateOwnedLocalInferenceHost(prisma, actor, params.hostId, deps.humanAuthority,
          async tx => {
          if (action !== 'revoke') return controlLocalInferenceResource(tx, {
            action, custodianUserId: actor.actor.actorId,
            hostId: params.hostId, organizationId: actor.tenant.organizationId,
          })
          await tx.localInferenceHost.update({ where: { id: params.hostId },
            data: { authorizationRevision: { increment: 1 }, revokedAt: new Date() } })
          await tx.agentLocalInferenceBinding.updateMany({
            where: { hostId: params.hostId, status: { in: ['active', 'pending'] } },
            data: { reason: 'host_revoked', status: 'revoked' },
          })
          return true
        })
        if (!updated) { sendApiError(reply, 404, 'NOT_FOUND', 'Local host not found.'); return reply }
      } catch (error) {
        if (!sendBindingError(reply, error)) throw error
        return reply
      }
      return createApiResponse({ ok: true })
    })
  }
}
