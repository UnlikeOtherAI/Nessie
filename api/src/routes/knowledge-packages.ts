import { readStreamCapped } from '../lib/markdown.js'
import { selectedTeamIdOf } from '@nessie/db'
import { ensureWireframeConversation } from '@nessie/team-admin'
import { z } from 'zod'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { editDocumentPackage } from '@nessie/knowledge'
import { PackageDeltaSchema, parseDocumentPackage } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { exportDocumentPackage, importDocumentPackage, PACKAGE_ZIP_MAX_BYTES } from '../services/document-package-archive.js'
import { emitAuditEvent } from '../services/audit.js'
import { actorAuthorType, attachPageEnvelope, createKnowledgeAccess, requireKnowledgePolicy,
  requestIds, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'

const ImportQuerySchema = z.object({
  parentPageId: z.string().uuid().optional(), title: z.string().min(1).max(512).optional(),
})

const ReplacementQuery = z.object({ revision: z.string().regex(/^\d+$/u).transform(Number).pipe(z.number().int().nonnegative()) })

const readPackageUpload = async (request: FastifyRequest, reply: FastifyReply) => {
  const file = await request.file()
  if (!file) {
    sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
    return null
  }
  const bytes = await readStreamCapped(file.file, PACKAGE_ZIP_MAX_BYTES, { drain: true })
  if (!bytes || file.file.truncated) {
    sendApiError(reply, 413, 'FILE_TOO_LARGE', 'This package exceeds the import limit')
    return null
  }
  return { filename: file.filename, bytes }
}

export const registerKnowledgePackageRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const access = createKnowledgeAccess(deps)
  const base = '/api/knowledge-base/pages/:pageId/package'

  app.post('/api/knowledge-base/spaces/:spaceId/packages/import', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const decision = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const query = parseInput(ImportQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const { spaceId } = request.params as { spaceId: string }
    const viewer = await access.buildViewer(actor)
    const space = await access.accessSpaceForPageCreate(actor, spaceId, viewer, query.parentPageId ?? null, reply)
    if (!space) return reply
    const file = await readPackageUpload(request, reply)
    if (!file) return reply
    try {
      const content = importDocumentPackage(file.bytes)
      const page = await access.provider.createPage({
        organizationId: actor.tenant.organizationId, projectId: space.projectId, spaceId,
        parentPageId: query.parentPageId ?? null, kind: 'package',
        title: (query.title ?? file.filename ?? 'wireframe').replace(/\.wf\.zip$/iu, ''),
        body: JSON.stringify(content), authorId: actor.actor.actorId, authorType: actorAuthorType(actor),
        createdBy: actor.actor.actorId,
      })
      await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'kb.page.created',
        resourceType: 'knowledge_page', resourceId: page.id, outcome: 'success',
        metadata: { spaceId, kind: 'package', importedFrom: 'wf.zip' }, ...requestIds(request) })
      return reply.code(201).send(createApiResponse(attachPageEnvelope(page, decision)))
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'PACKAGE_INVALID', message: 'The wireframe package could not be imported', statusCode: 400,
      })
    }
  })

  app.put(base, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!(await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'edit'))) return reply
    const query = parseInput(ReplacementQuery, request.query, reply, 'query')
    if (!query) return reply
    const { pageId } = request.params as { pageId: string }
    const page = await access.provider.getPage(actor.tenant.organizationId, pageId)
    if (!page || page.kind !== 'package') return sendApiError(reply, 404, 'PACKAGE_NOT_FOUND', 'Package not found')
    const viewer = await access.buildViewer(actor)
    if (!(await access.accessPageSpace(actor, page, viewer, 'write', reply))) return reply
    const file = await readPackageUpload(request, reply)
    if (!file) return reply
    try {
      const updated = await editDocumentPackage(access.provider, page, {
        revision: query.revision, replacement: importDocumentPackage(file.bytes),
        authorId: actor.actor.actorId, authorType: actorAuthorType(actor),
      })
      await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'kb.page.updated',
        resourceType: 'knowledge_page', resourceId: pageId, outcome: 'success',
        metadata: { revision: updated.revision, importedFrom: 'wf.zip' }, ...requestIds(request) })
      return createApiResponse({ pageId, revision: updated.revision, versionId: updated.latestVersion?.id })
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'PACKAGE_INVALID', message: 'The wireframe package could not be saved', statusCode: 400,
      })
    }
  })

  app.get(`${base}/download`, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!(await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'read'))) return reply
    const { pageId } = request.params as { pageId: string }
    const page = await access.provider.getPage(actor.tenant.organizationId, pageId)
    if (!page || page.kind !== 'package') return sendApiError(reply, 404, 'PACKAGE_NOT_FOUND', 'Package not found')
    const viewer = await access.buildViewer(actor)
    if (!(await access.accessPageSpace(actor, page, viewer, 'read', reply))) return reply
    if (!page.latestVersion?.body) return sendApiError(reply, 409, 'PACKAGE_EMPTY', 'Package content is unavailable')
    const filename = `${page.title.replace(/(?:\.wf)?(?:\.zip)?$/iu, '').replace(/[\r\n"\\/]/gu, '_')}.wf.zip`
    return reply.header('Content-Type', 'application/zip').header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `attachment; filename="wireframe.wf.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`)
      .send(exportDocumentPackage(parseDocumentPackage(page.latestVersion.body)))
  })

  app.post(`${base}/conversation`, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const teamId = selectedTeamIdOf(actor.tenant)
    if (actor.actor.actorType !== 'user' || !teamId) {
      return sendApiError(reply, 403, 'PACKAGE_CONVERSATION_UNAVAILABLE', 'Select a team to edit this package')
    }
    if (!(await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'edit'))) return reply
    const { pageId } = request.params as { pageId: string }
    const page = await access.provider.getPage(actor.tenant.organizationId, pageId)
    if (!page || page.kind !== 'package') return sendApiError(reply, 404, 'PACKAGE_NOT_FOUND', 'Package not found')
    const viewer = await access.buildViewer(actor)
    if (!(await access.accessPageSpace(actor, page, viewer, 'write', reply))) return reply
    return createApiResponse(await ensureWireframeConversation(deps.prisma, {
      organizationId: actor.tenant.organizationId, teamId, userId: actor.actor.actorId, pageId,
    }))
  })

  app.patch(base, { bodyLimit: 4 * 1024 * 1024 }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const decision = await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const delta = parseInput(PackageDeltaSchema, request.body, reply)
    if (!delta) return reply
    const { pageId } = request.params as { pageId: string }
    const page = await access.provider.getPage(actor.tenant.organizationId, pageId)
    if (!page || page.kind !== 'package') return sendApiError(reply, 404, 'PACKAGE_NOT_FOUND', 'Package not found')
    const viewer = await access.buildViewer(actor)
    if (!(await access.accessPageSpace(actor, page, viewer, 'write', reply))) return reply
    try {
      const updated = await editDocumentPackage(access.provider, page, {
        delta, authorId: actor.actor.actorId, authorType: actorAuthorType(actor),
      })
      await emitAuditEvent(deps.prisma, { actorContext: actor, action: 'kb.page.updated',
        resourceType: 'knowledge_page', resourceId: page.id, outcome: 'success',
        metadata: { revision: updated.revision }, ...requestIds(request) })
      return createApiResponse(attachPageEnvelope(updated, decision))
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'PACKAGE_EDIT_INVALID', message: 'The package edit could not be saved', statusCode: 400,
      })
    }
  })
}
