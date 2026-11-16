import type { FastifyInstance } from 'fastify'
import {
  agentCoreTokenBudget,
  canReadSpace,
  CoreDocumentArchivedError,
  ensureAgentDocsSpace,
  readCanonicalAgentCore,
  resolveAgentDocumentProjectId,
  type KnowledgeProvider,
} from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { assertAgentFieldAuthority, AgentEditAuthorityError } from '@nessie/team-admin'
import { AgentDocumentsResponseSchema } from '@nessie/schemas'

import { createApiResponse, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import { migrateLegacyAgentCoreDocuments } from '../services/agent-core-documents.js'
import { registerAgentCoreRestoreRoute } from './agent-core-restore.js'

type AgentDocumentRouteDeps = RouteDeps & {
  knowledgeProvider?: KnowledgeProvider
}

import type { AuthorizedActionContext } from '@nessie/schemas'
import { AgentPageReadRefusal, agentNotFound, type AgentPageRead } from '../services/agent-page-read.js'

/** The docs endpoint's response operation, also used by the page composite. */
export const readAgentDocuments = async (deps: AgentDocumentRouteDeps, actorContext: AuthorizedActionContext,
  agentId: string, read?: AgentPageRead) => {
  const { prisma } = deps
  const { provider, buildViewer, canReadVersion } = createKnowledgeAccess(deps)
  if (!await (read?.accessible() ?? deps.isAgentAccessibleToActor(actorContext, agentId))) agentNotFound()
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
      return AgentDocumentsResponseSchema.parse({ space: null })
    }
    if (agent.systemManaged) {
      return AgentDocumentsResponseSchema.parse({
        projectedCoreDocuments: [
          { filename: 'AGENTS.md', markdown: agent.systemPrompt ?? '', role: 'identity' },
          { filename: 'personality.md', markdown: agent.speakingStyle ?? '', role: 'working_rules' },
        ],
        space: null,
      })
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
    const viewer = await buildViewer(actorContext, read ? await read.live() : undefined)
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
    if (!reference) return AgentDocumentsResponseSchema.parse({ space: null })

    // Agent visibility and document readability are separate entitlements.
    // Resolve the canonical knowledge read verdict so the tab can explain an
    // unreadable home instead of mounting a team whose requests all 403.
    const space = await provider.getSpace(actorContext.tenant.organizationId, reference.id)
    if (!space) {
      return AgentDocumentsResponseSchema.parse({ space: null })
    }
    if (!canReadSpace(space, viewer)) {
      return AgentDocumentsResponseSchema.parse({
        space: { canRead: false },
      })
    }

    if (archived) {
      if (!archived.sources.every(source => source.document.spaceId === space.id
        && canReadVersion(viewer, source.document))) {
        return AgentDocumentsResponseSchema.parse({ space: { canRead: false } })
      }
      let canRestore = actorContext.actor.actorType === 'user'
      try {
        await assertAgentFieldAuthority(prisma, { sourceActor: actorContext,
          organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId,
          userId: actorContext.actor.actorId, uoaIdentity: actorContext.actionContext.uoaIdentity }, agent, {})
      } catch (error) {
        if (!(error instanceof AgentEditAuthorityError)) throw error
        canRestore = false
      }
      return AgentDocumentsResponseSchema.parse({
        space: { id: space.id, name: space.name, canRead: true },
        core: { state: 'restore_required', canRestore, files: archived.archived.map(({ document }) => ({
          role: document.role, filename: document.title, pageId: document.pageId, versionId: document.versionId,
        })) },
      })
    }

    const versionReadDenied = new Error('Agent core version read denied')
    let canonicalCore: Awaited<ReturnType<typeof readCanonicalAgentCore>> = null
    try {
      canonicalCore = await readCanonicalAgentCore(prisma, deps.fileService, {
        agentId: agent.id,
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

    return AgentDocumentsResponseSchema.parse({
      ...(canonicalCore
        ? {
            core: { state: canonicalCore.estimatedTokens > agentCoreTokenBudget()
              ? 'oversized' as const : 'active' as const },
          }
        : {}),
      ...(canonicalCore
        ? {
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
    })
}

export const registerAgentDocumentRoutes = (app: FastifyInstance, deps: AgentDocumentRouteDeps): void => {
  registerAgentCoreRestoreRoute(app, deps)
  app.get('/api/agents/:agentId/docs', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    try {
      return createApiResponse(await readAgentDocuments(deps, actor, (request.params as { agentId: string }).agentId))
    } catch (error) {
      if (!(error instanceof AgentPageReadRefusal)) throw error
      const failure = error.failure
      return sendApiError(reply, failure.status, failure.code, failure.message, failure.field, failure.details)
    }
  })
}
