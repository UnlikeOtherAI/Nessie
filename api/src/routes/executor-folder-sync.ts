import {
  confirmFolderSync,
  decideFolderSyncHeldDeletes,
  disableFolderSync,
  listFolderSyncComputers,
  pauseFolderSync,
  publishFolderSyncStatus,
  readFolderSyncStatus,
  reauthorizeFolderSync,
  resolveFolderSyncConflict,
  resumeFolderSync,
} from '@nessie/executor-manage'
import type { AuditAction, AuthorizedActionContext, FolderSyncStatusResponse } from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'

import {
  FolderSyncComputersResponseSchema,
  FolderSyncConfirmRequestSchema,
  FolderSyncConflictParamsSchema,
  FolderSyncExecutorParamsSchema,
  FolderSyncHeldDeletesDecisionRequestSchema,
  FolderSyncResolveConflictRequestSchema,
  FolderSyncResolveConflictResponseSchema,
  FolderSyncStatusQuerySchema,
  FolderSyncStatusResponseSchema,
  FolderSyncTransitionRequestSchema,
} from '../contracts/executor-folder-sync.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { sendFolderSyncError } from './executor-daemon-sync-routes.js'
import type { RouteDeps } from './types.js'

/**
 * The person's side of folder sync (docs/standards/folder-sync.md → "Person
 * routes"): the computer's Sync tab and the Documents doorway. Each route is
 * a thin wrapper over `@nessie/executor-manage`, which decides who may do
 * what — the pairing owner manages, an organisation owner or admin sees the
 * status and may turn it off, anyone else is told the computer does not
 * exist. A changed sync is announced to the owner's sockets, and every
 * transition is audited as the person who made it.
 */

type Transition = (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string,
) => Promise<FolderSyncStatusResponse>

const TRANSITIONS: ReadonlyArray<{ path: string; action: AuditAction; run: Transition }> = [
  { path: 'pause', action: 'executor.folder_sync.paused', run: pauseFolderSync },
  { path: 'resume', action: 'executor.folder_sync.resumed', run: resumeFolderSync },
  { path: 'disable', action: 'executor.folder_sync.disabled', run: disableFolderSync },
  { path: 'reauthorize', action: 'executor.folder_sync.reauthorized', run: reauthorizeFolderSync },
]

export const registerExecutorFolderSyncRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  const personOf = (request: FastifyRequest, reply: FastifyReply): AuthorizedActionContext | null => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }

  const executorIdOf = (request: FastifyRequest, reply: FastifyReply): string | null => {
    const parsed = FolderSyncExecutorParamsSchema.safeParse(request.params)
    if (parsed.success) return parsed.data.executorId
    sendApiError(reply, 404, 'EXECUTOR_FOLDER_SYNC_NOT_FOUND', 'Computer not found.')
    return null
  }

  /** The owner's Sync tab reads it again; a failed announcement never fails the change. */
  const announce = async (request: FastifyRequest, executorId: string): Promise<void> => {
    try {
      await publishFolderSyncStatus(prisma, deps.realtimeHub, executorId)
    } catch (error) {
      request.log.warn({ err: error, executorId }, 'Folder sync notification failed')
    }
  }

  const audit = (
    request: FastifyRequest, actor: AuthorizedActionContext, action: AuditAction, executorId: string,
    metadata: Record<string, unknown> = {},
  ) => emitAuditEvent(prisma, {
    actorContext: actor, action, resourceType: 'executor', resourceId: executorId, outcome: 'success',
    metadata, ipAddress: request.ip, userAgent: request.headers['user-agent'],
  })

  /** Runs a person's request and maps a refusal; `null` means the reply is already sent. */
  const attempt = async <T>(reply: FastifyReply, work: () => Promise<T>): Promise<T | null> => {
    try {
      return await work()
    } catch (error) {
      if (sendFolderSyncError(reply, error)) return null
      throw error
    }
  }

  app.get('/api/executors/folder-sync', async (request, reply) => {
    const actor = personOf(request, reply)
    if (!actor) return reply
    const answer = await attempt(reply, () => listFolderSyncComputers(prisma, actor))
    return answer ? createApiResponse(FolderSyncComputersResponseSchema.parse(answer)) : reply
  })

  app.get('/api/executors/:executorId/folder-sync', async (request, reply) => {
    const actor = personOf(request, reply)
    if (!actor) return reply
    const executorId = executorIdOf(request, reply)
    if (!executorId) return reply
    const query = parseInput(FolderSyncStatusQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    const answer = await attempt(reply, () => readFolderSyncStatus(prisma, actor, executorId, query))
    return answer ? createApiResponse(FolderSyncStatusResponseSchema.parse(answer)) : reply
  })

  app.post('/api/executors/:executorId/folder-sync/confirm', async (request, reply) => {
    const actor = personOf(request, reply)
    if (!actor) return reply
    const executorId = executorIdOf(request, reply)
    if (!executorId) return reply
    const body = parseInput(FolderSyncConfirmRequestSchema, request.body ?? {}, reply)
    if (!body) return reply
    const answer = await attempt(reply, () => confirmFolderSync(prisma, actor, executorId, body))
    if (!answer) return reply
    await audit(request, actor, 'executor.folder_sync.confirmed', executorId, {
      includeSensitive: body.includeSensitive, rootLabel: answer.rootLabel,
    })
    await announce(request, executorId)
    return createApiResponse(FolderSyncStatusResponseSchema.parse(answer))
  })

  for (const transition of TRANSITIONS) {
    app.post(`/api/executors/:executorId/folder-sync/${transition.path}`, async (request, reply) => {
      const actor = personOf(request, reply)
      if (!actor) return reply
      const executorId = executorIdOf(request, reply)
      if (!executorId) return reply
      if (!parseInput(FolderSyncTransitionRequestSchema, request.body ?? {}, reply)) return reply
      const answer = await attempt(reply, () => transition.run(prisma, actor, executorId))
      if (!answer) return reply
      await audit(request, actor, transition.action, executorId, { status: answer.status })
      await announce(request, executorId)
      return createApiResponse(FolderSyncStatusResponseSchema.parse(answer))
    })
  }

  for (const decision of ['confirm', 'restore'] as const) {
    app.post(`/api/executors/:executorId/folder-sync/held-deletes/${decision}`, async (request, reply) => {
      const actor = personOf(request, reply)
      if (!actor) return reply
      const executorId = executorIdOf(request, reply)
      if (!executorId) return reply
      const body = parseInput(FolderSyncHeldDeletesDecisionRequestSchema, request.body ?? {}, reply)
      if (!body) return reply
      const answer = await attempt(reply,
        () => decideFolderSyncHeldDeletes(prisma, actor, executorId, { batchId: body.batchId, decision }))
      if (!answer) return reply
      await announce(request, executorId)
      return createApiResponse(FolderSyncStatusResponseSchema.parse(answer))
    })
  }

  app.post('/api/executors/:executorId/folder-sync/conflicts/:conflictId/resolve', async (request, reply) => {
    const actor = personOf(request, reply)
    if (!actor) return reply
    const params = FolderSyncConflictParamsSchema.safeParse(request.params)
    if (!params.success) {
      sendApiError(reply, 404, 'EXECUTOR_FOLDER_SYNC_NOT_FOUND', 'Conflict not found.')
      return reply
    }
    const body = parseInput(FolderSyncResolveConflictRequestSchema, request.body ?? {}, reply)
    if (!body) return reply
    const { executorId, conflictId } = params.data
    const answer = await attempt(reply, () => resolveFolderSyncConflict(prisma, actor, executorId, conflictId, body))
    if (!answer) return reply
    await announce(request, executorId)
    return createApiResponse(FolderSyncResolveConflictResponseSchema.parse(answer))
  })
}
