import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { isKnowledgeConflictError } from '@nessie/knowledge'
import { SaveChatAttachmentToDocsBodySchema, SavedChatAttachmentDocumentSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { KnowledgeAttachmentSaveError, saveChatAttachmentToDocs } from '../services/knowledge-attachment-save.js'
import { createKnowledgeAccess, requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'
import { apiKnowledgeProviderOptions } from '../services/knowledge-provider-options.js'
import { sendFileServiceError } from './uploads.js'

const paramsSchema = z.object({ id: z.string().uuid() })

export const registerKnowledgeAttachmentSaveRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const { buildViewer } = createKnowledgeAccess(deps)
  app.post('/api/attachments/:id/save-to-docs', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(paramsSchema, request.params, reply, 'params')
    const body = parseInput(SaveChatAttachmentToDocsBodySchema, request.body, reply)
    if (!params || !body) return reply
    if (!await requireKnowledgePolicy(deps, actor, reply, 'knowledge_page', 'create')) return reply
    const viewer = await buildViewer(actor)
    try {
      const result = await saveChatAttachmentToDocs({
        prisma: deps.prisma, fileService: deps.fileService, providerOptions: apiKnowledgeProviderOptions(deps),
      }, actor, viewer, params.id, body)
      return reply.code(201).send(createApiResponse(SavedChatAttachmentDocumentSchema.parse(result)))
    } catch (error) {
      if (error instanceof KnowledgeAttachmentSaveError) {
        const status = error.code === 'SOURCE_TOO_LARGE' ? 413 : error.code === 'WRITE_REFUSED' ? 403 : error.code === 'SAVE_CONFLICT' ? 409
          : error.code === 'SAVED_DOCUMENT_GONE' ? 410 : 404
        return sendApiError(reply, status, error.code, error.message)
      }
      if (sendFileServiceError(reply, error)) return reply
      if (isKnowledgeConflictError(error)) return sendApiError(reply, 409, 'SAVE_CONFLICT', error.message)
      throw error
    }
  })
}
