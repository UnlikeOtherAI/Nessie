import type { FastifyInstance } from 'fastify'
import { attributionFromActorContext } from '@nessie/runtime'
import { isAdminActor } from '@nessie/schemas'
import {
  assertAgentModelSelection,
  generateAvatarForNewAgent,
  ledgerAgentModelCatalogRequestHeaders,
  listAgentModelOptionsForUser,
  resolveAgentAvatarStyleSafely,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../../platform/audit.js'
import {
  createApiResponse,
  parseInput,
  sendApiError,
  sendCreated,
} from '../../../platform/http.js'
import { createKnowledgeAccess } from '../../../routes/knowledge-base-access.js'
import { listLocalInferenceModelOptions } from '../../inference/public.js'
import {
  AgentModelOptionSchema,
  AgentRecordSchema,
  CreateAgentBodySchema,
} from '../contracts/agents.js'
import type { AgentsSectionDeps } from '../deps.js'
import { migrateLegacyAgentCoreDocuments } from '../services/agent-core-documents.js'
import {
  createAgentRecord,
  listAgentsForUser,
  validateAgentCreateInput,
} from '../services/agents.js'
import { countPausedPrivateAgents } from '../services/private-agent-lifecycle.js'
import {
  registerAgentAvatarRoutes,
  validateAgentAvatarAttachment,
} from './agent-avatar.js'
import { registerAgentBindingRoutes } from './agent-bindings.js'
import { registerAgentDeleteRoutes } from './agent-delete.js'
import { registerAgentDocumentRoutes } from './agent-documents.js'
import { AgentModelTeamQuerySchema, resolveAgentModelTeam } from './agent-model-team.js'
import { registerAgentReadRoutes } from './agent-read.js'
import {
  sendAgentAvatarGenerationError,
  sendAgentManagementError,
  sendAgentModelCatalogError,
  sendAgentModelSelectionError,
  sendProtectedPolicyError,
} from './agent-route-errors.js'
import { registerAgentSpecialistRoutes } from './agent-specialists.js'
import { registerAgentUpdateRoutes } from './agent-update.js'

const ListAgentsQuerySchema = z.object({ scope: z.string().optional() })

export type AgentRouteDeps = Pick<
  AgentsSectionDeps,
  | 'authSecret'
  | 'config'
  | 'createAgentVisibilityScope'
  | 'fileService'
  | 'isAgentAccessibleToActor'
  | 'knowledgeProvider'
  | 'ledgerIdentity'
  | 'prisma'
  | 'realtimeHub'
  | 'requireActorContext'
  | 'requireOrgAdmin'
  | 'requireOwner'
  | 'requireUserActor'
  | 'sharedModelClient'
>

export const registerAgentRoutes = (app: FastifyInstance, deps: AgentRouteDeps): void => {
  const {
    prisma,
    requireActorContext,
    requireOwner,
  } = deps

  // The agent route is an in-context doorway to the same core Markdown
  // authority as Documents. Reuse the normal provider so indexing and
  // publication hooks remain in the one writer pipeline.
  const coreKnowledge = createKnowledgeAccess(deps)

  registerAgentDocumentRoutes(app, deps)
  registerAgentDeleteRoutes(app, deps)
  registerAgentSpecialistRoutes(app, deps)
  registerAgentUpdateRoutes(app, deps)
  registerAgentAvatarRoutes(app, deps)
  registerAgentBindingRoutes(app, deps)
  registerAgentReadRoutes(app, deps)

  app.get('/', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    // Owner OR admin: an admin manages everything they can see, so narrowing
    // the list to bound agents for them hid exactly the agents they are
    // entitled to place. The route that acts on the list agrees (the binding
    // routes take `requireOrgAdmin`), which is the pairing Rule zero asks for
    // — a picker must offer what the route accepts.
    const isOwner = isAdminActor(actorContext)
    // `?scope=all` opts the Agents page into the read-only system tier (the
    // Personal Assistant and other `systemManaged` agents) so it can group them
    // under its Personal / Global tabs. Every other caller omits it and gets the
    // unchanged non-system list.
    const query = parseInput(ListAgentsQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const includeSystemManaged = query.scope === 'all'
    const agents = await listAgentsForUser(
      prisma,
      actorContext.actor.actorId,
      actorContext.tenant.organizationId,
      isOwner,
      includeSystemManaged,
    )
    return createApiResponse(AgentRecordSchema.array().parse(agents))
  })

  // This is intentionally a count-only owner surface. The Members tree needs
  // to signal dormant private automation without turning private agents into
  // an organization-browsable directory.
  app.get('/paused-private-count', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const count = await countPausedPrivateAgents(
      prisma,
      actorContext.tenant.organizationId,
    )
    return createApiResponse({ count })
  })

  app.get('/models', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const query = parseInput(AgentModelTeamQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply

    const team = await resolveAgentModelTeam(deps, actorContext, reply, query.agentId)
    if (!team) return reply
    const { teamId } = team

    // Two independent sources: the deployment's Ledger catalogue and this
    // person's own linked subscriptions. A Ledger failure must not hide the
    // subscriptions — that would take away the one option still able to run —
    // so the composer resolves them separately and only reports the Ledger
    // error when it produced nothing at all.
    const effectiveUserId = actorContext.actionContext.effectiveUserId ?? actorContext.actor.actorId
    const [{ ledgerError, options }, localOptions] = await Promise.all([
      listAgentModelOptionsForUser(prisma, {
        config: deps.config.model,
        ...(process.env.LEDGER_PUBLIC_URL
          ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL }
          : {}),
        organizationId: actorContext.tenant.organizationId,
        requestHeaders: await ledgerAgentModelCatalogRequestHeaders({
          actorContext,
          ledgerIdentity: deps.ledgerIdentity,
        }),
        teamId,
        userId: effectiveUserId,
      }),
      listLocalInferenceModelOptions(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId,
        userId: effectiveUserId,
      }),
    ])
    if (ledgerError && options.length === 0 && localOptions.length === 0) {
      sendApiError(reply, 503, ledgerError.code, ledgerError.message)
      return reply
    }
    return createApiResponse(AgentModelOptionSchema.array().parse([...localOptions, ...options]))
  })

  app.post('/', { config: { rateLimitBucket: 'agentWriteIp' } }, async (request, reply) => {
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
    if (body.todosEnabled === true && !actorContext.actor.roles?.includes('owner')) {
      sendApiError(
        reply,
        403,
        'AGENT_TODOS_OWNER_REQUIRED',
        'Only organization owners can enable to-dos for an agent.',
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
      })
      let modelSubscriptionId: string | null = null
      if (body.model !== undefined || body.provider !== undefined) {
        const selection = await assertAgentModelSelection(prisma, {
          actingUserId: actorContext.actor.actorId,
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
      const generatedAvatar = await generateAvatarForNewAgent({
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
      agent = await createAgentRecord(prisma, {
        modelSubscriptionId,
        avatarAttachmentId: body.avatarAttachmentId ?? generatedAvatar?.avatarAttachmentId,
        avatarBackgroundColor: generatedAvatar?.avatarBackgroundColor,
        effort: body.effort,
        model: body.model,
        name: body.name,
        organizationId: actorContext.tenant.organizationId,
        // The person clicking "create" is this agent's steward, so a member
        // keeps sight of it before it is bound to any channel.
        ownerUserId: actorContext.actor.actorId,
        projectId: actorContext.tenant.projectId,
        provider: body.provider,
        role: body.role ?? 'assistant',
        runLimits: body.runLimits,
        systemPrompt: body.systemPrompt,
        teamId: actorContext.tenant.teamId,
        todosEnabled: body.todosEnabled,
        voiceName: body.voiceName,
        speakingStyle: body.speakingStyle,
        toolPolicy: body.toolPolicy,
        visibility: body.visibility,
      })
    } catch (error) {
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
    await migrateLegacyAgentCoreDocuments(
      prisma,
      coreKnowledge.provider,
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

    return sendCreated(reply, AgentRecordSchema.parse(agent))
  })
}
