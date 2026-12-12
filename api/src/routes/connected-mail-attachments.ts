import { Readable } from 'node:stream'
import AdmZip from 'adm-zip'
import { fileContentDisposition } from '@nessie/runtime'
import {
  ConnectedMailConversationParamsSchema,
  ConnectedMailSaveToDocsInputSchema,
  ConnectedMailSaveToDocsResponseSchema,
  MESSAGE_UPLOAD_MAX_BYTES,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  listConnectedMailAccounts,
  readConnectedMailAttachment,
  readConnectedMailConversation,
  type Actor,
  type ConnectedMailDeps,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createKnowledgeFilePage } from '../services/knowledge-file-create.js'
import { resolveKnowledgeSpaceWrite } from '../services/knowledge-space-write.js'
import { createKnowledgeAccess, requireKnowledgePolicy } from './knowledge-base-access.js'
import { KnowledgeFileRowError } from '../services/knowledge-file-store.js'
import { sendFileServiceError } from './uploads.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'
import type { RouteDeps } from './types.js'

type ActorFn = (
  request: FastifyRequest,
  reply: FastifyReply,
) => { context: AuthorizedActionContext; mailActor: Actor } | null

const MessageParamsSchema = ConnectedMailConversationParamsSchema.extend({
  messageId: z.string().min(1).max(500),
}).strict()

const AttachmentParamsSchema = MessageParamsSchema.extend({
  attachmentIndex: z.coerce.number().int().min(0).max(99),
}).strict()

const FolderQuerySchema = z.object({
  folder: z.string().min(1).max(500).optional(),
}).strict()

const isPersonalOnlySpace = (
  space: { visibility?: string; userId?: string | null; memberUserIds: string[]; memberAgentIds: string[] },
  userId: string,
): boolean =>
  space.visibility === 'private'
  && space.userId === userId
  && space.memberUserIds.every((id) => id === userId)
  && space.memberAgentIds.length === 0

const uniqueArchiveEntryName = (filename: string, used: Set<string>): string => {
  const clean = filename.replace(/[\\/]/g, '_').trim() || 'attachment'
  let candidate = clean
  let suffix = 2
  const dot = clean.lastIndexOf('.')
  const stem = dot > 0 ? clean.slice(0, dot) : clean
  const ext = dot > 0 ? clean.slice(dot) : ''
  while (used.has(candidate.toLowerCase())) {
    candidate = `${stem} (${suffix++})${ext}`
  }
  used.add(candidate.toLowerCase())
  return candidate
}

export const registerConnectedMailAttachmentRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: {
    actor: ActorFn
    requireMutation: (request: FastifyRequest, reply: FastifyReply) => boolean
    fail: (reply: FastifyReply, error: unknown) => FastifyReply
    serviceDeps: ConnectedMailDeps
    noStore: (reply: FastifyReply) => void
  },
): void => {
  const { prisma, fileService } = deps
  const { actor, requireMutation, fail, serviceDeps, noStore } = options
  const knowledgeAccess = createKnowledgeAccess(deps)

  app.post(
    '/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/messages/:messageId/attachments/:attachmentIndex/save-to-docs',
    async (request, reply) => {
      const resolved = actor(request, reply)
      if (!resolved || !requireMutation(request, reply)) return reply
      const params = parseInput(AttachmentParamsSchema, request.params, reply, 'params')
      const body = parseInput(ConnectedMailSaveToDocsInputSchema, request.body, reply)
      if (!params || !body) return reply
      noStore(reply)
      if (!await requireKnowledgePolicy(deps, resolved.context, reply, 'knowledge_page', 'create')) return reply
      const accounts = await listConnectedMailAccounts(prisma, resolved.mailActor, {
        id: params.accountId,
        source: params.source,
      })
      const account = accounts[0]
      if (!account || !account.canRead) {
        return sendApiError(reply, 404, 'NOT_FOUND', 'Mail account is unavailable')
      }
      const viewer = await knowledgeAccess.buildViewer(resolved.context)
      const destination = await resolveKnowledgeSpaceWrite(
        knowledgeAccess.provider,
        resolved.mailActor.organizationId,
        body.spaceId,
        viewer,
      )
      if (destination.kind === 'missing') {
        return sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Docs space not found')
      }
      if (destination.kind === 'denied') {
        return knowledgeAccess.denyAccess(reply, 'WRITE_NOT_PERMITTED')
      }
      if (account.scope === 'personal'
        && !isPersonalOnlySpace(destination.space, resolved.mailActor.userId)
        && body.confirmSharedSpace !== true) {
        return sendApiError(
          reply,
          409,
          'CONFIRM_SHARED_SPACE_REQUIRED',
          'Confirm saving an attachment from a personal mailbox into a shared team space.',
        )
      }
      try {
        const attachment = await readConnectedMailAttachment(prisma, resolved.mailActor, {
          ...params,
          ...(body.folder ? { folder: body.folder } : {}),
        }, serviceDeps)
        const outcome = await createKnowledgeFilePage(
          {
            prisma,
            provider: knowledgeAccess.provider,
            fileService,
          },
          {
            actor: resolved.context,
            space: destination.space,
            parentPageId: body.parentPageId,
            title: body.title ?? attachment.filename,
            filename: attachment.filename,
            mime: attachment.contentType,
            body: Object.assign(Readable.from([attachment.content]), { truncated: false }),
          },
        )
        if (outcome.kind !== 'created') {
          return sendApiError(reply, 413, 'SOURCE_TOO_LARGE', 'Attachment exceeds the document import limit.')
        }
        return reply.code(201).send(createApiResponse(ConnectedMailSaveToDocsResponseSchema.parse({
          pageId: outcome.row.id,
          spaceId: outcome.row.spaceId,
          title: outcome.row.title,
          attachmentId: outcome.attachmentId,
        })))
      } catch (error) {
        if (error instanceof KnowledgeFileRowError) {
          return sendKnowledgeMutationError(request, reply, error.cause, {
            code: 'KNOWLEDGE_PAGE_INVALID', message: 'File node could not be created', statusCode: 400,
          })
        }
        if (sendFileServiceError(reply, error)) return reply
        return fail(reply, error)
      }
    },
  )

  app.get(
    '/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/messages/:messageId/attachments.zip',
    async (request, reply) => {
      const resolved = actor(request, reply)
      if (!resolved) return reply
      const params = parseInput(MessageParamsSchema, request.params, reply, 'params')
      const query = parseInput(FolderQuerySchema, request.query, reply, 'query')
      if (!params || !query) return reply
      noStore(reply)
      try {
        const conversation = await readConnectedMailConversation(
          prisma,
          resolved.mailActor,
          { source: params.source, accountId: params.accountId, threadId: params.threadId, ...query },
          serviceDeps,
        )
        const message = conversation.messages.find((item) => item.id === params.messageId)
        if (!message || message.attachments.length === 0) {
          return sendApiError(reply, 404, 'NOT_FOUND', 'No attachments found for this message')
        }
        const zip = new AdmZip()
        const usedNames = new Set<string>()
        let totalBytes = 0
        for (let index = 0; index < message.attachments.length; index += 1) {
          const file = await readConnectedMailAttachment(prisma, resolved.mailActor, {
            ...params,
            ...query,
            attachmentIndex: index,
          }, serviceDeps)
          totalBytes += file.content.byteLength
          if (totalBytes > MESSAGE_UPLOAD_MAX_BYTES) {
            return sendApiError(reply, 413, 'ATTACHMENTS_TOO_LARGE', 'Combined attachments exceed the 25 MiB limit.')
          }
          zip.addFile(uniqueArchiveEntryName(file.filename, usedNames), file.content)
        }
        const archive = zip.toBuffer()
        reply.header('Content-Type', 'application/zip')
        reply.header('Content-Length', archive.byteLength)
        reply.header('Content-Disposition', fileContentDisposition('attachment', 'attachments.zip'))
        reply.header('X-Content-Type-Options', 'nosniff')
        reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
        reply.header('Referrer-Policy', 'no-referrer')
        return reply.send(archive)
      } catch (error) {
        return fail(reply, error)
      }
    },
  )
}
