import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { buildKnowledgeHome, canReadSpace, listNativePageSummaries, pageAncestorPaths } from '@nessie/knowledge'
import { KnowledgeDirectoryPageSchema, KnowledgeDirectorySpaceSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { attachPageEnvelope, attachSpaceEnvelope, createKnowledgeAccess, requireKnowledgePolicy,
  type KnowledgeRouteDeps } from './knowledge-base-access.js'

/** Exact metadata refreshes reuse the ordinary reader's team, share and source authority. */
export const registerKnowledgeDirectoryRoutes = (
  app: FastifyInstance, deps: KnowledgeRouteDeps, access: ReturnType<typeof createKnowledgeAccess>,
): void => {
  const { prisma, requireActorContext } = deps
  const { buildViewer, accessSpace, accessPageSpace, buildDisclosureViewer, pageShareAllows } = access
  const paramsSchema = z.object({ id: z.string().uuid() })
  app.get('/api/knowledge-base/directory/spaces/:id', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(paramsSchema, request.params, reply, 'params')
    if (!params) return reply
    const decision = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_space', 'view')
    if (!decision) return reply
    const viewer = await buildViewer(actor)
    const space = await accessSpace(actor, params.id, viewer, 'read', reply)
    if (!space) return reply
    const project = await prisma.project.findFirst({ where: {
      id: space.projectId, organizationId: actor.tenant.organizationId,
    }, select: { name: true, avatarEmoji: true, avatarAttachmentId: true } })
    const row = attachSpaceEnvelope(space, decision, viewer, actor)
    const home = buildKnowledgeHome({ spaceId: space.id, spaceName: space.name,
      spaceMetadata: space.metadata, ownerAgentId: space.ownerAgentId, projectId: space.projectId,
      projectName: project?.name ?? null }, [])
    return createApiResponse(KnowledgeDirectorySpaceSchema.parse({ space: row, rootKind: home.rootKind,
      root: { spaceId: space.id, name: space.name, canWrite: row.canWrite,
        canManageAccess: row.canManageAccess, visibility: space.visibility, writeRestricted: space.writeRestricted,
        ownerAgentId: space.ownerAgentId, projectId: space.projectId, projectName: home.projectName,
        ...(home.rootKind === 'project' ? {
          projectAvatarEmoji: project?.avatarEmoji ?? null,
          projectAvatarAttachmentId: project?.avatarAttachmentId ?? null,
        } : {}),
        updatedAt: space.updatedAt } }))
  })
  app.get('/api/knowledge-base/directory/pages/:id', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(paramsSchema, request.params, reply, 'params')
    if (!params) return reply
    const decision = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'view')
    if (!decision) return reply
    const viewer = await buildViewer(actor)
    const [page] = await listNativePageSummaries(prisma, { organizationId: actor.tenant.organizationId,
      pageIds: [params.id], disclosureViewer: buildDisclosureViewer(viewer) ?? undefined })
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const space = await accessPageSpace(actor, page, viewer, 'read', reply, true)
    if (!space) return reply
    const listInSpace = canReadSpace(space, viewer)
    const [project, paths, share, canEditSharedPage] = await Promise.all([
      prisma.project.findFirst({ where: { id: space.projectId, organizationId: actor.tenant.organizationId },
        select: { name: true } }),
      pageAncestorPaths(prisma, { organizationId: actor.tenant.organizationId, pageIds: [page.id], viewer }),
      viewer.userId ? prisma.knowledgePageShare.findUnique({ where: {
        pageId_granteeUserId: { pageId: page.id, granteeUserId: viewer.userId },
      } }) : null,
      !listInSpace && !page.publishedReadOnly && pageShareAllows(actor, page, viewer, 'write'),
    ])
    const home = buildKnowledgeHome({ spaceId: space.id, spaceName: space.name, spaceMetadata: space.metadata,
      ownerAgentId: space.ownerAgentId, projectId: space.projectId, projectName: project?.name ?? null },
    paths.get(page.id) ?? [])
    const virtual = { id: page.id, title: page.title, kind: page.kind, status: page.status,
      mime: page.mime ?? null, sizeBytes: page.sizeBytes ?? null, createdBy: page.createdBy,
      createdAt: page.createdAt, updatedAt: page.updatedAt,
      sharedByLink: page.sharedByLink === true,
      indexing: page.indexing ?? { state: 'not_applicable' }, home }
    const visiblePage = { ...page, parentPageId: home.parentPath.at(-1)?.id ?? null }
    return createApiResponse(KnowledgeDirectoryPageSchema.parse({ page: attachPageEnvelope(visiblePage, decision), home,
      listInSpace, canEditSharedPage,
      shared: share ? { ...virtual, access: share.access, sharedAt: share.createdAt.toISOString(),
        sharedByUserId: share.grantedByUserId } : null }))
  })
}
