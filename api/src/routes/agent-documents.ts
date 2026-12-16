import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import {
  agentCoreTokenBudget, AgentCoreConflictError, pendingCoreFiles,
  canReadSpace,
  CoreDocumentArchivedError,
  ensureAgentDocsSpace,
  readCanonicalAgentCore,
  resolveAgentDocumentProjectId,
  type KnowledgeProvider,
} from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { assertAgentFieldAuthority, AgentEditAuthorityError } from '@nessie/team-admin'
import { AgentCoreReconcileError, reconcileAgentCoreForPerson } from '../services/agent-core-reconcile.js'
import { sendAgentEditAuthorityError } from './agent-route-errors.js'
import { parseInput } from '../lib/api.js'
import { AgentDocumentsResponseSchema, ReconcileAgentCoreDocumentBodySchema } from '@nessie/schemas'

import { createApiResponse, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import { migrateLegacyAgentCoreDocuments } from '../services/agent-core-documents.js'
import { registerAgentCoreRestoreRoute } from './agent-core-restore.js'

type AgentDocumentRouteDeps = RouteDeps & {
  knowledgeProvider?: KnowledgeProvider
}

/**
 * The thin human-facing reference from an agent to its documents home. Page,
 * file, and settings requests continue through the knowledge routes and their
 * canonical per-space read/write checks.
 */
export const registerAgentDocumentRoutes = (
  app: FastifyInstance,
  deps: AgentDocumentRouteDeps,
): void => {
  registerAgentCoreRestoreRoute(app, deps)
  const { prisma, requireActorContext, isAgentAccessibleToActor } = deps
  const access = createKnowledgeAccess(deps)
  const { provider, buildViewer, canReadVersion } = access

  app.post('/api/v1/agents/:agentId/core-documents/reconcile', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const body = parseInput(ReconcileAgentCoreDocumentBodySchema, request.body, reply)
    if (!body) return reply
    const { agentId } = routeParams(request.params, 'agentId')
    try {
      const changed = await reconcileAgentCoreForPerson(deps, actor, agentId, body)
      if (changed === null) return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply.code(204).send()
    } catch (error) {
      if (sendAgentEditAuthorityError(reply, error)) return reply
      if (error instanceof AgentCoreConflictError || error instanceof AgentCoreReconcileError) {
        return sendApiError(reply, 409, error.code, error.message)
      }
      throw error
    }
  })

  app.get('/api/v1/agents/:agentId/docs', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { agentId } = routeParams(request.params, 'agentId')
    if (!(await isAgentAccessibleToActor(actorContext, agentId))) {
      sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return reply
    }

    const agent = await prisma.agent.findFirst({
      where: { id: agentId, organizationId: actorContext.tenant.organizationId },
      select: {
        id: true,
        name: true,
        projectId: true,
        speakingStyle: true,
        systemManaged: true,
        systemPrompt: true,
        organizationId: true, ownerUserId: true, todosEnabled: true, visibility: true, teamId: true,
      },
    })
    if (!agent) {
      return createApiResponse(AgentDocumentsResponseSchema.parse({ space: null }))
    }
    if (agent.systemManaged) {
      return createApiResponse(AgentDocumentsResponseSchema.parse({
        projectedCoreDocuments: [
          { filename: 'AGENTS.md', markdown: agent.systemPrompt ?? '', role: 'identity' },
          { filename: 'personality.md', markdown: agent.speakingStyle ?? '', role: 'working_rules' },
        ],
        space: null,
      }))
    }
    const documentProjectId = await resolveAgentDocumentProjectId(prisma, {
      agentId: agent.id,
      organizationId: actorContext.tenant.organizationId,
      preferredProjectId: agent.projectId,
    })
    // Documents are a human doorway, not a side-effect of whether an agent has
    // a complete tool configuration. Opening the tab provisions the existing
    // home and attempts the one-time legacy core migration.
    const ensured = await ensureAgentDocsSpace(prisma, {
      agentId: agent.id,
      agentName: agent.name,
      organizationId: actorContext.tenant.organizationId,
      projectId: documentProjectId,
    })
    // Establish the request's durable inference origin before the provider
    // transaction queues its derived Markdown projection for indexing.
    const viewer = await buildViewer(actorContext)
    let archived: CoreDocumentArchivedError | undefined
    await migrateLegacyAgentCoreDocuments(prisma, provider, deps.fileService, {
      agentId: agent.id,
      attribution: attributionFromActorContext(actorContext),
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    }).catch((error: unknown) => {
      if (!(error instanceof CoreDocumentArchivedError)) throw error
      archived = error
    })
    const reference = await prisma.knowledgeSpace.findUnique({
      where: { id: ensured.spaceId }, select: { id: true, name: true },
    })
    if (!reference) return createApiResponse(AgentDocumentsResponseSchema.parse({ space: null }))

    // Agent visibility and document readability are separate entitlements.
    // Resolve the canonical knowledge read verdict so the tab can explain an
    // unreadable home instead of mounting a team whose requests all 403.
    const space = await provider.getSpace(actorContext.tenant.organizationId, reference.id)
    if (!space) {
      return createApiResponse(AgentDocumentsResponseSchema.parse({ space: null }))
    }
    if (!canReadSpace(space, viewer)) {
      return createApiResponse(AgentDocumentsResponseSchema.parse({
        space: { canRead: false },
      }))
    }

    const canEdit = async () => {
      if (actorContext.actor.actorType !== 'user' || actorContext.actionContext.agentCredentialId
        || actorContext.actionContext.machinePurpose) return false
      try {
        await assertAgentFieldAuthority(prisma, { sourceActor: actorContext,
          organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId,
          userId: actorContext.actor.actorId, uoaIdentity: actorContext.actionContext.uoaIdentity }, agent, {})
      } catch (error) {
        if (!(error instanceof AgentEditAuthorityError)) throw error
        return false
      }
      return true
    }
    if (archived) {
      if (!archived.sources.every(source => source.document.spaceId === space.id
        && canReadVersion(viewer, source.document))) {
        return createApiResponse(AgentDocumentsResponseSchema.parse({ space: { canRead: false } }))
      }
      const canRestore = await canEdit()
      return createApiResponse(AgentDocumentsResponseSchema.parse({
        space: { id: space.id, name: space.name, canRead: true },
        core: { state: 'restore_required', canRestore, files: archived.archived.map(({ document }) => ({
          role: document.role, filename: document.title, pageId: document.pageId, versionId: document.versionId,
        })) },
      }))
    }

    const versionReadDenied = new Error('Agent core version read denied')
    let canonicalCore: Awaited<ReturnType<typeof readCanonicalAgentCore>> = null
    try {
      canonicalCore = await readCanonicalAgentCore(prisma, deps.fileService, {
        agentId: agent.id,
        allowProvenEmpty: true,
        authorize: async (document) => {
          if (document.spaceId !== reference.id
            || !canReadSpace(space, viewer)
            || !canReadVersion(viewer, document)) {
            throw versionReadDenied
          }
        },
        organizationId: actorContext.tenant.organizationId,
      })
    } catch (error) {
      if (error !== versionReadDenied) throw error
    }

    const files = canonicalCore && viewer.disclosureViewer
      ? await pendingCoreFiles(prisma, actorContext.tenant.organizationId, agent.id,
        { ...viewer, disclosureViewer: viewer.disclosureViewer }) : []
    const long = canonicalCore && canonicalCore.estimatedTokens > agentCoreTokenBudget()
    return createApiResponse(AgentDocumentsResponseSchema.parse({
      ...(canonicalCore
        ? {
            core: files.length ? { state: 'draft_pending', files, long, canEdit: await canEdit() }
              : { state: long ? 'long' : 'active' },
            coreDocuments: canonicalCore.documents.map((document) => ({
              ...document,
              filename: document.role === 'identity' ? 'AGENTS.md' : 'personality.md',
            })),
          }
        : {}),
      space: {
        id: space.id,
        name: space.name,
        canRead: true,
      },
    }))
  })
}
