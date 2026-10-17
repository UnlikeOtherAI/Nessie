import { createExecutorAgentRecord } from '../services/executor-agent-create.js'
import { LocalInferenceBindingError } from '../services/local-inference-bindings.js'
import { isAdminActor } from '@nessie/schemas'
import type { FastifyInstance } from 'fastify'
import { AgentRecordSchema, CreateAgentBodySchema } from '../contracts/agents.js'
import { canReadSpace, readCanonicalAgentCore } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import {
  cloneAgentRecord, createAgentRecord, validateAgentCreateInput,
} from '../services/agents.js'
import {
  assertAgentModelSelection,
  generateAvatarForNewAgent,
  ledgerAgentModelCatalogRequestHeaders,
  resolveAgentAvatarStyleSafely,
  type UoaRosterDeps,
} from '@nessie/team-admin'
import {
  sendAgentOwnerAuthorityError,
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
  ownerRosterDeps: UoaRosterDeps = {},
): void => {
  const { prisma, requireActorContext } = deps

  app.post('/api/agents', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(CreateAgentBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const ownerTeamId = actorContext.tenant.teamId
    if (!ownerTeamId) {
      sendApiError(reply, 400, 'AGENT_TEAM_REQUIRED', 'Choose a team before creating an agent.')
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
      // Validate before a missing avatar triggers billed prompt/image calls.
      await validateAgentCreateInput(prisma, {
        organizationId: actorContext.tenant.organizationId,
        ownerUserId: actorContext.actor.actorId,
        toolPolicy: body.toolPolicy,
        visibility: body.visibility,
      }, {
        teamId: ownerTeamId,
        ownerRosterDeps,
        actor: {
          userId: actorContext.actor.actorId,
          ...(actorContext.actionContext.uoaIdentity
            ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
        },
      })
      let modelSubscriptionId: string | null = null
      if (!body.executorModelSelection
        && (body.model !== undefined || body.provider !== undefined || body.modelSubscriptionId !== undefined)) {
        const selection = await assertAgentModelSelection(prisma, {
          subscriptionSecrets: deps.subscriptionSecrets,
          actingUserId: actorContext.actor.actorId,
          ...(actorContext.actionContext.uoaIdentity
            ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
          config: deps.config.model,
          ...(process.env.LEDGER_PUBLIC_URL
            ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
            : {}),
          model: body.model,
          modelSubscriptionId: body.modelSubscriptionId,
          organizationId: actorContext.tenant.organizationId,
          ownerUserId: actorContext.actor.actorId,
          provider: body.provider,
          requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
            actorContext,
            ledgerIdentity: deps.ledgerIdentity,
          }),
          teamId: actorContext.tenant.teamId,
        })
        modelSubscriptionId = selection.modelSubscriptionId
      }
      // The one shared generate-then-attach seam, so a chat-created agent gets
      // the same face this route gives. A failed picture never fails the
      // creation — the agent works without one, and the person can generate one
      // from the detail page.
      const generatedAvatar = body.executorModelSelection ? null : await generateAvatarForNewAgent({
        actorContext,
        agent: {
          name: body.name,
          role: body.role ?? 'assistant',
          systemPrompt: body.systemPrompt,
        },
        config: deps.config.model,
        existingAvatarAttachmentId: body.avatarAttachmentId,
        fileService: deps.fileService,
        ledgerIdentity: deps.ledgerIdentity,
        modelClient: deps.sharedModelClient,
        onFailure: (error) => {
          request.log.warn(
            { err: error },
            'agent avatar generation failed; creating the agent without one',
          )
        },
        // The same remembered style the Agent Designer draws in, so an agent
        // made from the form and one made in chat look like they belong to the
        // same person.
        style: await resolveAgentAvatarStyleSafely(prisma, {
          organizationId: actorContext.tenant.organizationId,
          teamId: actorContext.tenant.teamId ?? null,
          userId: actorContext.actor.actorId,
        }),
      })
      const createInput = {
        modelSubscriptionId,
        avatarAttachmentId: body.avatarAttachmentId ?? generatedAvatar?.avatarAttachmentId,
        avatarBackgroundColor: generatedAvatar?.avatarBackgroundColor,
        effort: body.effort, contextStrategy: body.contextStrategy,
        defaultRunCreditCap: body.defaultRunCreditCap,
        model: body.model,
        name: body.name,
        organizationId: actorContext.tenant.organizationId,
        // The person clicking "create" is this agent's steward, so a member
        // keeps sight of it before it is bound to any channel.
        ownerUserId: actorContext.actor.actorId,
        ownerActor: {
          userId: actorContext.actor.actorId,
          ...(actorContext.actionContext.uoaIdentity
            ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
        },
        projectId: actorContext.tenant.projectId,
        provider: body.provider,
        role: body.role ?? 'assistant',
        systemPrompt: body.systemPrompt,
        teamId: ownerTeamId,
        todosEnabled: body.todosEnabled,
        voiceName: body.voiceName,
        speakingStyle: body.speakingStyle,
        toolPolicy: body.toolPolicy,
        visibility: body.visibility,
      }
      agent = body.executorModelSelection
        ? await createExecutorAgentRecord(prisma, createInput, {
          organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId,
          userId: actorContext.actor.actorId, uoaIdentity: actorContext.actionContext.uoaIdentity,
        }, body.executorModelSelection, deps.config, ownerRosterDeps)
        : await createAgentRecord(prisma, createInput, ownerRosterDeps)
    } catch (error) {
      if (error instanceof LocalInferenceBindingError) {
        sendApiError(reply, error.code === 'NOT_FOUND' ? 404 : 403, error.code, error.message)
        return reply
      }
      if (sendAgentOwnerAuthorityError(reply, error)) return reply
      if (sendProtectedPolicyError(reply, error)) return reply
      if (sendAgentManagementError(reply, error)) return reply
      if (sendAgentModelCatalogError(reply, error)) return reply
      if (sendAgentModelSelectionError(reply, error)) return reply
      if (sendAgentAvatarGenerationError(reply, error)) return reply
      throw error
    }

    // New agents cross the same boundary immediately. Their creation fields
    // seed the first Markdown versions; no later Designer save is allowed to
    // revive a second writable prompt column.
    await coreKnowledge.buildViewer(actorContext)
    const publicationProvider = await coreKnowledge.createPublicationProvider(actorContext)
    await migrateLegacyAgentCoreDocuments(
      prisma,
      publicationProvider,
      deps.fileService,
      {
        agentId: agent.id,
        attribution: attributionFromActorContext(actorContext),
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      },
    )

    // Provenance: a column transfer overwrites the current steward, so who
    // originally created an agent survives only in the tamper-evident chain.
    // Nothing emitted this before, which is exactly why no honest ownership
    // backfill was possible for existing rows.
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'agent.created',
      metadata: { ownerUserId: actorContext.actor.actorId },
      outcome: 'success',
      resourceId: agent.id,
      resourceType: 'agent',
    })

    return reply.code(201).send(createApiResponse(AgentRecordSchema.parse(agent)))
  })
}

export const registerAgentCloneRoutes = (
  app: FastifyInstance, deps: RouteDeps, coreKnowledge: ReturnType<typeof createKnowledgeAccess>,
  ownerRosterDeps: UoaRosterDeps = {},
): void => {
  const { prisma, requireActorContext, isAgentAccessibleToActor } = deps

  app.post('/api/agents/:agentId/clone', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId } = request.params as { agentId: string }
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const coreViewer = await coreKnowledge.buildViewer(actorContext)
    const coreReadDenied = new Error('Agent core document read denied')
    let sourceCore: Awaited<ReturnType<typeof readCanonicalAgentCore>>
    try {
      sourceCore = await readCanonicalAgentCore(prisma, deps.fileService, {
        agentId,
        authorize: async (document) => {
          const space = await coreKnowledge.provider.getSpace(
            actorContext.tenant.organizationId,
            document.spaceId,
          )
          if (!space
            || !canReadSpace(space, coreViewer)
            || !coreKnowledge.canReadVersion(coreViewer, document)) {
            throw coreReadDenied
          }
        },
        organizationId: actorContext.tenant.organizationId,
      })
    } catch (error) {
      if (error === coreReadDenied) {
        sendApiError(reply, 403, 'AGENT_CORE_DOCUMENT_READ_DENIED', 'You cannot copy this agent’s core instructions')
        return reply
      }
      throw error
    }

    let cloned
    try {
      cloned = await cloneAgentRecord(
        prisma,
        agentId,
        actorContext.tenant.organizationId,
        actorContext.actor.actorId,
        sourceCore ? { speakingStyle: sourceCore.speakingStyle, systemPrompt: sourceCore.systemPrompt } : undefined,
        {
          userId: actorContext.actor.actorId,
          ...(actorContext.actionContext.uoaIdentity
            ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
        },
        ownerRosterDeps,
      )
    } catch (error) {
      if (sendAgentOwnerAuthorityError(reply, error)) return reply
      if (sendAgentManagementError(reply, error)) return reply
      throw error
    }
    if (!cloned) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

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

    return reply.code(201).send(createApiResponse(AgentRecordSchema.parse(cloned)))
  })
}
