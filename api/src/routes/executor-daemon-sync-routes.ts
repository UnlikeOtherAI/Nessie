import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { writeAuditEntry } from '@nessie/db'
import {
  archiveFolderSyncPage,
  beginFolderSyncUpload,
  completeFolderSyncUpload,
  createFolderSyncPage,
  FOLDER_SYNC_RATE,
  FolderSyncError,
  handshakeFolderSync,
  moveFolderSyncPage,
  publishFolderSyncStatus,
  pullFolderSyncChanges,
  putFolderSyncUploadPart,
  readFolderSyncVersionBytes,
  reportFolderSync,
  snapshotFolderSync,
  writeFolderSyncDocument,
  type FolderSyncChangesDeps,
  type FolderSyncUploadDeps,
} from '@nessie/executor-manage'
import { createNativeKnowledgeProvider, spreadsheetRendition } from '@nessie/knowledge'
import { createPgListener, type PgListener } from '@nessie/runtime'
import {
  AuthorizedActionContextSchema,
  EXECUTOR_FOLDER_SYNC_ENVELOPE_HEADER,
  EXECUTOR_FOLDER_SYNC_SIGNATURE_HEADER,
  FOLDER_SYNC_PART_BYTES,
  FolderSyncArchiveRequestSchema,
  FolderSyncArchiveResponseSchema,
  FolderSyncChangesRequestSchema,
  FolderSyncChangesResponseSchema,
  FolderSyncCreatePageRequestSchema,
  FolderSyncHandshakeRequestSchema,
  FolderSyncHandshakeResponseSchema,
  FolderSyncMoveRequestSchema,
  FolderSyncPageResponseSchema,
  FolderSyncReportRequestSchema,
  FolderSyncReportResponseSchema,
  FolderSyncSnapshotRequestSchema,
  FolderSyncSnapshotResponseSchema,
  FolderSyncUploadBeginRequestSchema,
  FolderSyncUploadBeginResponseSchema,
  FolderSyncUploadCompleteRequestSchema,
  FolderSyncUploadPartResponseSchema,
  FolderSyncWriteDocumentRequestSchema,
  type AuditAction,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveAdminOrigin } from '../lib/public-admin-origin.js'
import { emitAuditEvent } from '../services/audit.js'
import { executorPairingNames } from '../services/executor-pairing-identity.js'
import { withKnowledgeInferenceActorContext } from '../services/knowledge-inference-origin.js'
import { createKnowledgePageWithReceiptInTransaction } from '../services/knowledge-page-creations.js'
import { sendExecutorError } from './executor-route-errors.js'
import { createSpreadsheetRouteContext, type SpreadsheetRouteContext } from './knowledge-spreadsheets-context.js'
import { apiKnowledgeProviderOptions } from './knowledge-provider-options.js'
import type { RouteDeps } from './types.js'

/**
 * The daemon's folder-sync routes (docs/standards/folder-sync.md → "Wire"):
 * public, signed by the machine key under the `sync` domain, admitted by
 * `@nessie/executor-manage` in the order the standard gives. The two byte
 * routes carry their signed envelope in headers; the part route takes the raw
 * part as `application/octet-stream`, parsed only inside its own scope.
 *
 * Rate limits: the global hook's `executorSyncIp` / `executorSyncDownloadIp` /
 * `executorSyncBytesIp` per IP before anything is parsed, then the
 * per-executor windows after the signature (`FOLDER_SYNC_RATE`).
 */

const PART_BODY_LIMIT = FOLDER_SYNC_PART_BYTES + 1024
const JSON_BODY_LIMIT = 6 * 1024 * 1024
const UUID = z.string().uuid()

export const sendFolderSyncError = (reply: FastifyReply, error: unknown): boolean => {
  if (error instanceof FolderSyncError) {
    if (error.code === 'EXECUTOR_FOLDER_SYNC_RATE_LIMITED') {
      reply.header('retry-after', String(FOLDER_SYNC_RATE.windowMs / 1000))
    }
    sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
    return true
  }
  return sendExecutorError(reply, error)
}

/** The owner as the sync row captured them: whose writes these are, for the audit chain. */
const auditOwner = async (prisma: PrismaClient, executorId: string) => {
  const row = await prisma.executorFolderSync.findUnique({ where: { executorId }, select: { humanAuthority: true } })
  const parsed = AuthorizedActionContextSchema.safeParse(row?.humanAuthority)
  return parsed.success ? parsed.data : null
}

/**
 * `spreadsheetContext` is the process's one spreadsheet service
 * (`register-api-routes.ts`), so a rendition reads the same model cache as the
 * spreadsheet routes. A harness that registers these routes alone gets its
 * own, built on first use.
 */
export const registerExecutorDaemonSyncRoutes = (
  app: FastifyInstance, deps: RouteDeps, spreadsheetContext?: SpreadsheetRouteContext,
): void => {
  const { prisma } = deps
  const knowledgeOptions = apiKnowledgeProviderOptions(deps)
  const provider = createNativeKnowledgeProvider(prisma, knowledgeOptions)
  let spreadsheets: SpreadsheetRouteContext | null = spreadsheetContext ?? null
  // Opened only by a daemon that waits.
  let listener: PgListener | null = null
  app.addHook('onClose', async () => { await listener?.close() })
  const syncDeps: FolderSyncUploadDeps & FolderSyncChangesDeps = {
    humanAuthority: deps.humanAuthority,
    fileService: deps.fileService,
    provider,
    knowledgeOptions,
    withActorContext: withKnowledgeInferenceActorContext,
    createPageWithReceipt: (tx, actor, key, body, input, onCreated) =>
      createKnowledgePageWithReceiptInTransaction(tx, provider, actor, key, body, input, onCreated),
    renderSpreadsheet: (input) =>
      spreadsheetRendition((spreadsheets ??= createSpreadsheetRouteContext(deps)).service, input),
    maxUploadBytes: deps.config.storage.maxUploadBytes,
    get listener() { return listener ??= createPgListener(deps.config.database.url) },
  }

  const audit = async (
    request: FastifyRequest, executorId: string, action: AuditAction, resourceId: string,
    metadata: Record<string, unknown> = {},
  ) => {
    const actorContext = await auditOwner(prisma, executorId)
    if (!actorContext) return
    await emitAuditEvent(prisma, {
      actorContext, action, resourceType: 'knowledge_page', resourceId, outcome: 'success',
      metadata: { ...metadata, via: 'folder_sync', executorId },
      ipAddress: request.ip, userAgent: request.headers['user-agent'],
    })
  }

  /** A new request or report reaches the owner's Sync tab; announcing never fails the call. */
  const announce = async (request: FastifyRequest, executorId: string) => {
    try {
      await publishFolderSyncStatus(prisma, deps.realtimeHub, executorId)
    } catch (error) {
      request.log.warn({ err: error, executorId }, 'Folder sync notification failed')
    }
  }

  /** One signed JSON route: parse, run, answer through `schema`, map refusals. */
  const route = <TBody, TAnswer>(
    path: string,
    bodySchema: z.ZodType<TBody, z.ZodTypeDef, unknown>,
    answerSchema: z.ZodType<TAnswer, z.ZodTypeDef, unknown>,
    handler: (body: TBody, request: FastifyRequest, reply: FastifyReply) => Promise<TAnswer>,
  ) => app.post(path, { bodyLimit: JSON_BODY_LIMIT, config: { public: true } }, async (request, reply) => {
    const body = parseInput(bodySchema, request.body, reply)
    if (!body) return reply
    try {
      return createApiResponse(answerSchema.parse(await handler(body, request, reply)))
    } catch (error) {
      if (sendFolderSyncError(reply, error)) return reply
      throw error
    }
  })

  const pathId = (request: FastifyRequest, name: string): string => {
    const parsed = UUID.safeParse((request.params as Record<string, string>)[name])
    if (!parsed.success) throw new FolderSyncError('EXECUTOR_FOLDER_SYNC_ENVELOPE_INVALID', `The ${name} is not an id.`)
    return parsed.data
  }

  route('/api/executor-daemon/sync/handshake', FolderSyncHandshakeRequestSchema, FolderSyncHandshakeResponseSchema,
    async (body, request) => {
      const outcome = await handshakeFolderSync(prisma, {
        adminOrigin: resolveAdminOrigin(deps.config) ?? deps.config.api.publicUrl ?? 'http://localhost',
        maxUploadBytes: deps.config.storage.maxUploadBytes,
        // The organisation's name for `<Organisation>/<Team>`, read as the
        // pairing claim reads it. Unreadable now: left out, and the daemon
        // asks its claim instead of naming a folder from a guess.
        organizationName: async (admitted) => {
          const executor = await prisma.executor.findUnique({ where: { id: admitted.id } })
          if (!executor) return null
          return executorPairingNames(prisma, executor, { assuranceResolver: deps.uoaAssuranceResolver })
            .then((names) => names.organization.name, (error: unknown) => {
              request.log.warn({ err: error, executorId: admitted.id }, 'Organisation name unavailable for folder sync')
              return null
            })
        },
      }, body)
      if (outcome.requested) {
        await writeAuditEntry(prisma, {
          organizationId: outcome.executor.organizationId, actorType: 'service', actorId: outcome.executor.id,
          action: 'executor.folder_sync.requested', resourceType: 'executor', resourceId: outcome.executor.id,
          outcome: 'success', requestId: randomUUID(),
          metadata: { rootLabel: outcome.sync.rootLabel },
        })
        await announce(request, outcome.executor.id)
      }
      return outcome.response
    })

  route('/api/executor-daemon/sync/snapshot', FolderSyncSnapshotRequestSchema, FolderSyncSnapshotResponseSchema,
    (body) => snapshotFolderSync(prisma, syncDeps, body))

  route('/api/executor-daemon/sync/changes', FolderSyncChangesRequestSchema, FolderSyncChangesResponseSchema,
    (body, _request, reply) => {
      // A daemon that hangs up ends its long-poll. The response is watched,
      // not the request: the request stream closes as soon as its body has
      // been read, which aborted every wait a millisecond after it began.
      const aborted = new AbortController()
      reply.raw.once('close', () => { if (!reply.raw.writableEnded) aborted.abort() })
      return pullFolderSyncChanges(prisma, syncDeps, body, { signal: aborted.signal })
    })

  route('/api/executor-daemon/sync/pages', FolderSyncCreatePageRequestSchema, FolderSyncPageResponseSchema,
    async (body, request) => {
      const answer = await createFolderSyncPage(prisma, syncDeps, body)
      await audit(request, body.executorId, 'kb.page.created', answer.page.id, { spaceId: body.spaceId })
      return answer
    })

  route('/api/executor-daemon/sync/pages/:pageId/document', FolderSyncWriteDocumentRequestSchema,
    FolderSyncPageResponseSchema, async (body, request) => {
      const answer = await writeFolderSyncDocument(prisma, syncDeps, pathId(request, 'pageId'), body)
      if (answer.outcome === 'written') {
        await audit(request, body.executorId, 'kb.page.updated', body.pageId, { versionId: answer.page.head?.versionId })
      }
      return answer
    })

  route('/api/executor-daemon/sync/pages/:pageId/move', FolderSyncMoveRequestSchema, FolderSyncPageResponseSchema,
    async (body, request) => {
      const answer = await moveFolderSyncPage(prisma, syncDeps, pathId(request, 'pageId'), body)
      if (answer.outcome === 'written') {
        await audit(request, body.executorId, 'kb.page.moved', body.pageId, { parentPageId: body.parentPageId })
      }
      return answer
    })

  // Audited once, when the archive is applied — a receipt replay is not
  // another archive — and with a held-delete batch only when the owner
  // confirmed that batch in Nessie.
  route('/api/executor-daemon/sync/pages/:pageId/archive', FolderSyncArchiveRequestSchema,
    FolderSyncArchiveResponseSchema, (body, request) => archiveFolderSyncPage(
      prisma, syncDeps, pathId(request, 'pageId'), body, {
        onApplied: (applied) => audit(request, body.executorId, 'kb.page.archived', body.pageId, {
          archivedPageIds: applied.archivedPageIds.length,
          heldDeleteBatchId: applied.heldDeleteBatchId,
          ...(applied.heldDeleteClaimed && applied.heldDeleteBatchId === null
            ? { heldDeleteDecidedOnComputer: true } : {}),
        }),
      }))

  route('/api/executor-daemon/sync/uploads', FolderSyncUploadBeginRequestSchema, FolderSyncUploadBeginResponseSchema,
    (body) => beginFolderSyncUpload(prisma, syncDeps, body))

  route('/api/executor-daemon/sync/uploads/:uploadId/complete', FolderSyncUploadCompleteRequestSchema,
    FolderSyncPageResponseSchema, async (body, request) => {
      const answer = await completeFolderSyncUpload(prisma, syncDeps, pathId(request, 'uploadId'), body)
      if (answer.outcome === 'created' || answer.outcome === 'written') {
        await audit(request, body.executorId, answer.outcome === 'created' ? 'kb.page.created' : 'kb.page.updated',
          answer.page.id, { versionId: answer.page.head?.versionId })
      }
      return answer
    })

  route('/api/executor-daemon/sync/report', FolderSyncReportRequestSchema, FolderSyncReportResponseSchema,
    async (body, request) => {
      const answer = (await reportFolderSync(prisma, body)).response
      await announce(request, body.executorId)
      return answer
    })

  app.get('/api/executor-daemon/sync/pages/:pageId/versions/:versionId/bytes', { config: { public: true } },
    async (request, reply) => {
      try {
        const download = await readFolderSyncVersionBytes(prisma, syncDeps, {
          pageId: pathId(request, 'pageId'),
          versionId: pathId(request, 'versionId'),
          envelopeHeader: request.headers[EXECUTOR_FOLDER_SYNC_ENVELOPE_HEADER],
          signatureHeader: request.headers[EXECUTOR_FOLDER_SYNC_SIGNATURE_HEADER],
          ...(typeof request.headers.range === 'string' ? { range: request.headers.range } : {}),
        })
        reply.code(download.status).headers(download.headers)
        return reply.send(download.body ?? '')
      } catch (error) {
        if (sendFolderSyncError(reply, error)) return reply
        throw error
      }
    })

  // The raw part parser exists only inside this scope, never for other routes.
  app.register(async (scope) => {
    scope.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: PART_BODY_LIMIT },
      (_request, body, done) => done(null, body))
    scope.put('/api/executor-daemon/sync/uploads/:uploadId/parts/:partNumber',
      { bodyLimit: PART_BODY_LIMIT, config: { public: true } }, async (request, reply) => {
        const partNumber = Number((request.params as { partNumber: string }).partNumber)
        if (!Number.isSafeInteger(partNumber) || partNumber < 1 || !Buffer.isBuffer(request.body)) {
          return sendApiError(reply, 400, 'EXECUTOR_FOLDER_SYNC_UPLOAD_INVALID', 'Send one part as application/octet-stream.')
        }
        try {
          const answer = await putFolderSyncUploadPart(prisma, syncDeps, {
            uploadId: pathId(request, 'uploadId'),
            partNumber,
            envelopeHeader: request.headers[EXECUTOR_FOLDER_SYNC_ENVELOPE_HEADER],
            signatureHeader: request.headers[EXECUTOR_FOLDER_SYNC_SIGNATURE_HEADER],
            bytes: request.body,
          })
          return createApiResponse(FolderSyncUploadPartResponseSchema.parse(answer))
        } catch (error) {
          if (sendFolderSyncError(reply, error)) return reply
          throw error
        }
      })
  })
}
