import { routeParams } from '../lib/request-input.js'
import { LocalInferenceBindingError } from '../services/local-inference-bindings.js'
import { isAdminActor } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { AgentRecordSchema, CreateAgentBodySchema } from '../contracts/agents.js'
import { attributionFromActorContext } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { captureApiFault } from '../lib/api-faults.js'
import { createAgentForPerson } from '../services/agent-creation.js'
import { readAgentCoreForPerson } from '../services/agent-core-read.js'
import { cloneAgentRecord } from '../services/agents.js'
import {
  sendAgentManagementError,
  sendAgentAvatarGenerationError,
  sendAgentModelCatalogError,
  sendAgentModelSelectionError,
  sendProtectedPolicyError,
} from './agent-route-errors.js'
import type { RouteDeps } from './types.js'
import { migrateLegacyAgentCoreDocuments } from '../services/agent-core-documents.js'
import { validateAgentAvatarAttachment } from './agent-avatar-admission.js'
import type { createKnowledgeAccess } from './knowledge-base-access.js'

export const registerAgentCreationRoutes = (
  app: FastifyInstance, deps: RouteDeps, coreKnowledge: ReturnType<typeof createKnowledgeAccess>,
): void => {
  const { requireActorContext } = deps

  app.post('/api/v1/agents', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(CreateAgentBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    // Creating an agent is member-level, but enabling its to-do capability is
    // agent configuration and therefore follows the owner-only update route.
    // Refuse the protected input instead of silently dropping it so callers
    // can distinguish an authorization failure from an ordinary disabled agent.
    if (body.todosEnabled === true && !isAdminActor(actorContext)) {
      sendApiError(
        reply,
        403,
        'AGENT_TODOS_OWNER_REQUIRED',
        'Only organization owners or admins can enable to-dos for an agent.',
      )
      return reply
    }

    if (
      body.avatarAttachmentId
      && !(await validateAgentAvatarAttachment({
        actorContext,
        attachmentId: body.avatarAttachmentId,
        deps,
        reply,
      }))
    ) {
      return reply
    }

    let agent
    try {
      agent = await createAgentForPerson(
        deps,
        coreKnowledge,
        actorContext,
        body,
        (error) => {
          request.log.warn(
            { err: error },
            'agent avatar generation failed; creating the agent without one',
          )
        },
        (error, agentId) => {
          request.log.warn(
            { agentId, err: error },
            'agent core document provisioning failed after commit; next read or run will repair',
          )
        },
      )
    } catch (error) {
      if (error instanceof LocalInferenceBindingError) {
        sendApiError(reply, error.code === 'NOT_FOUND' ? 404 : 403, error.code, error.message)
        return reply
      }
      if (sendProtectedPolicyError(reply, error)) return reply
      if (sendAgentManagementError(reply, error)) return reply
      if (sendAgentModelCatalogError(reply, error)) return reply
      if (sendAgentModelSelectionError(reply, error)) return reply
      if (sendAgentAvatarGenerationError(reply, error)) return reply
      throw error
    }

    return reply.code(201).send(createApiResponse(AgentRecordSchema.parse(agent)))
  })
}

export const registerAgentCloneRoutes = (
  app: FastifyInstance, deps: RouteDeps, coreKnowledge: ReturnType<typeof createKnowledgeAccess>,
): void => {
  const { prisma, requireActorContext, isAgentAccessibleToActor } = deps

  app.post('/api/v1/agents/:agentId/clone', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const sourceCore = await readAgentCoreForPerson(deps, coreKnowledge, actorContext, agentId)
    if (sourceCore === 'denied') {
      sendApiError(reply, 403, 'AGENT_CORE_DOCUMENT_READ_DENIED', 'You cannot copy this agent’s core instructions')
      return reply
    }

    const cloned = await cloneAgentRecord(
      prisma,
      agentId,
      actorContext.tenant.organizationId,
      actorContext.actor.actorId,
      sourceCore ? { speakingStyle: sourceCore.speakingStyle, systemPrompt: sourceCore.systemPrompt } : undefined,
      actorContext,
    )
    if (!cloned) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    try {
      await migrateLegacyAgentCoreDocuments(
        prisma,
        coreKnowledge.provider,
        deps.fileService,
        {
          agentId: cloned.id,
          attribution: attributionFromActorContext(actorContext),
          organizationId: actorContext.tenant.organizationId,
          ...(sourceCore
            ? {
                sourceDisclosure: Object.fromEntries(sourceCore.documents.map((document) => [
                  document.role,
                  {
                    basisScopes: document.basisScopes,
                    disclosureSources: document.disclosureSources,
                  },
                ])),
              }
            : {}),
          userId: actorContext.actor.actorId,
        },
      )
    } catch (error) {
      captureApiFault(error, 'agent_clone', 'agent_core_documents_provision_failed', request)
      request.log.warn(
        { agentId: cloned.id, err: error },
        'cloned agent core document provisioning failed after commit; next read or run will repair',
      )
    }

    return reply.code(201).send(createApiResponse(AgentRecordSchema.parse(cloned)))
  })
}
