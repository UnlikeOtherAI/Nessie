import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { editDocumentPackage } from '@nessie/knowledge'
import { PackageDeltaSchema, parseDocumentPackage } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { exportDocumentPackage, importDocumentPackage, PACKAGE_ZIP_MAX_BYTES } from '../services/document-package-archive.js'
import { emitAuditEvent } from '../services/audit.js'
import { actorAuthorType, attachPageEnvelope, createKnowledgeAccess, requireKnowledgePolicy,
  requestIds, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'

const ImportSchema = z.object({ archive: z.string().min(1).max(Math.ceil(PACKAGE_ZIP_MAX_BYTES * 4 / 3) + 4)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/u) }).strict()

export const registerKnowledgePackageRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const access = createKnowledgeAccess(deps)
  const base = '/api/knowledge-base/pages/:pageId/package'

  app.post('/api/knowledge-base/package-import', { bodyLimit: 6 * 1024 * 1024 }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!(await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'create'))) return reply
    const input = parseInput(ImportSchema, request.body, reply)
    if (!input) return reply
    try {
      return createApiResponse(importDocumentPackage(Buffer.from(input.archive, 'base64')))
    } catch (error) {
      return sendApiError(reply, 400, 'PACKAGE_INVALID', error instanceof Error ? error.message : 'Invalid package')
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
        publish: async (event, input) => {
          await deps.realtimeHub.publishDocumentEphemeral(input.pageId, input.organizationId, event, input.data)
        },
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
