import type { FastifyInstance } from 'fastify'
import {
  agentCoreTokenBudget,
  canReadSpace,
  CoreDocumentArchivedError,
  ensureAgentDocsSpace,
  readCanonicalAgentCore,
  resolveAgentDocumentProjectId,
  type KnowledgeProvider,
  type SpaceViewer,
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
import { AgentPageReadRefusal, agentNotFound, type AgentPageRead } from './agent-page-read.js'

/** The docs endpoint's response operation, also used by the page composite. */
export const readAgentDocuments = async (deps: AgentDocumentRouteDeps, actorContext: AuthorizedActionContext,
  agentId: string, read?: AgentPageRead) => {
  const { prisma } = deps
  const { provider, buildViewer, canReadVersion } = createKnowledgeAccess(deps)
  if (!await (read?.accessible() ?? deps.isAgentAccessibleToActor(actorContext, agentId))) agentNotFound()
  const agent = await (read?.agentFacts() ?? prisma.agent.findFirst({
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
  }))
  if (!agent || agent.organizationId !== actorContext.tenant.organizationId) {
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
  let reference: { id: string; name: string } | null
  let archived: CoreDocumentArchivedError | undefined
  let viewer: SpaceViewer | undefined
  if (read) {
    // The page is a read: setup and explicit document operations own provisioning.
    reference = await read.documentHome()
  } else {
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
    // The legacy standalone doorway still migrates before reading. Keep this
    // compatibility behavior out of the page, which must never repair on open.
    viewer = await buildViewer(actorContext)
    await migrateLegacyAgentCoreDocuments(prisma, provider, deps.fileService, {
      agentId: agent.id,
      attribution: attributionFromActorContext(actorContext),
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    }).catch((error: unknown) => {
      if (!(error instanceof CoreDocumentArchivedError)) throw error
      archived = error
    })
    reference = await prisma.knowledgeSpace.findUnique({
      where: { id: ensured.spaceId }, select: { id: true, name: true },
    })
  }
  if (!reference) return AgentDocumentsResponseSchema.parse({ space: null })
  const referenceId = reference.id

  // Agent visibility and document readability are separate entitlements.
  // Resolve the canonical knowledge read verdict so the tab can explain an
  // unreadable home instead of mounting a team whose requests all 403.
  const space = await (read?.documentSpace() ?? provider.getSpace(actorContext.tenant.organizationId, reference.id))
  if (!space) {
    return AgentDocumentsResponseSchema.parse({ space: null })
  }
  viewer ??= await (read?.knowledgeViewer() ?? buildViewer(actorContext))
  const documentViewer = viewer
  if (!canReadSpace(space, documentViewer)) {
    return AgentDocumentsResponseSchema.parse({
      space: { canRead: false },
    })
  }

  const versionReadDenied = new Error('Agent core version read denied')
  let canonicalCore: Awaited<ReturnType<typeof readCanonicalAgentCore>> = null
  if (!archived) try {
    canonicalCore = await readCanonicalAgentCore(prisma, deps.fileService, {
      agentId: agent.id,
      authorize: async (document) => {
        if (document.spaceId !== referenceId
          || !canReadSpace(space, documentViewer)
          || !canReadVersion(documentViewer, document)) {
          throw versionReadDenied
        }
      },
      organizationId: actorContext.tenant.organizationId,
      ...(read ? { sourceFacts: await read.coreSourceFacts(), readMarkdownAttachment: read.readCoreMarkdown } : {}),
    })
  } catch (error) {
    if (error instanceof CoreDocumentArchivedError) archived = error
    else if (error !== versionReadDenied) throw error
  }

  if (archived) {
    if (!archived.sources.every(source => source.document.spaceId === space.id
      && canReadVersion(documentViewer, source.document))) {
      return AgentDocumentsResponseSchema.parse({ space: { canRead: false } })
    }
    let canRestore = actorContext.actor.actorType === 'user'
    try {
      await assertAgentFieldAuthority(prisma, { ...(read ? {} : { sourceActor: actorContext }),
        ...(read ? { readFacts: await read.editReadFacts() } : {}),
        organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId,
        userId: actorContext.actor.actorId, uoaIdentity: actorContext.actionContext.uoaIdentity }, agent, {},
      read ? await read.live() : undefined)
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
