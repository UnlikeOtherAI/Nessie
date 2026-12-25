import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { canModifyProject, findAccessibleTask } from '@nessie/team-admin'
import { createTaskActivityGate } from './task-activity-gate.js'
import { canWriteSpace, collectTransferSubtree, isSpaceInViewerTeam } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  isAdminActor,
  TransferPagesBodySchema,
  TransferResultSchema,
  TransferStatusSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import {
  createKnowledgeAccess,
  requestIds,
  requireKnowledgePolicy,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'
import { apiKnowledgeProviderOptions } from '../services/knowledge-provider-options.js'
import {
  finishTransferCopy,
  runTransferTransaction,
  transferJobIdempotencyKey,
  type TransferOutcome,
} from './knowledge-transfer-run.js'
import { sendFileServiceError } from './uploads.js'

/**
 * Moving and copying pages between root folders (spaces).
 *
 * This is new API surface, not a widened `movePage`: the provider's move
 * requires the new parent to be in the page's own space and never changes
 * `spaceId`.
 *
 * The load-bearing fact: a move rewrites the pages **and every chunk's scope
 * mirror** in one transaction. Retrieval reads the chunk row alone, so a chunk
 * left on the old scope would keep answering the old audience — a moved
 * document would still be findable by people who can no longer open it. The
 * annotations' denormalised `spaceId` and the storage ledger move with them.
 *
 * Up to `TRANSFER_SYNCHRONOUS_MAX_PAGES` the whole thing is one request; above
 * it the route stamps the roots, enqueues `knowledge.transfer` and answers 202.
 *
 * Contract: docs/plans/2026-09-16-documents-finder-ui/transfer.md §2–5.
 *
 *   POST /api/v1/knowledge/transfers
 *   GET  /api/v1/knowledge/transfers/:transferId
 */

// `TransferPagesBodySchema.acknowledged` is `z.literal(true)`, so a caller that
// omits it fails schema validation with a generic VALIDATION_ERROR. The design
// gives that case its own code, which the client never sees but an API caller
// must, so the wire is parsed leniently here and the literal is re-checked by
// name. The Wave 0 schema still validates the accepted body below.
const LenientTransferBodySchema = TransferPagesBodySchema
  .omit({ acknowledged: true })
  .extend({ acknowledged: z.boolean().optional() })

const TransferParamsSchema = z.object({ transferId: z.string().uuid() })

type JobStatusRow = {
  status: string
  error_message: string | null
  payload: Prisma.JsonValue
}

// `queue_jobs` has four statuses; a transfer's tray speaks four of its own.
// A `pending` row that already carries an attempt is a retry the queue is
// holding, which is still "queued" to the person watching.
const transferStatusFromJob = (status: string): 'queued' | 'running' | 'done' | 'failed' => {
  switch (status) {
    case 'processing':
      return 'running'
    case 'done':
      return 'done'
    case 'dead':
      return 'failed'
    default:
      return 'queued'
  }
}

const readJobProgress = (
  payload: Prisma.JsonValue,
): { operation: 'move' | 'copy'; done: number; total: number; error: string | null } => {
  const record = (payload && typeof payload === 'object' && !Array.isArray(payload))
    ? (payload as Record<string, unknown>)
    : {}
  const progress = (record['progress'] && typeof record['progress'] === 'object')
    ? (record['progress'] as Record<string, unknown>)
    : {}
  return {
    operation: record['operation'] === 'copy' ? 'copy' : 'move',
    done: typeof progress['done'] === 'number' ? progress['done'] : 0,
    total: typeof progress['total'] === 'number' ? progress['total'] : 0,
    error: typeof progress['error'] === 'string' ? progress['error'] : null,
  }
}

export const registerKnowledgeTransferRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
): void => {
  const { prisma, requireActorContext, fileService } = deps
  const taskGate = createTaskActivityGate(deps)
  const { provider, buildViewer, accessPageSpace } = createKnowledgeAccess(deps)

  // A copied published document is chunked inside the copy's own transaction
  // and must enqueue its embed pass there too, exactly as an ordinary save
  // does — otherwise the copy is chunked but never embedded and stays invisible
  // to semantic search, which is the opposite of the "searchable within
  // seconds" the copy-by-content-hash path exists to give it. The hooks are
  // the knowledge routes' own; a copy writes its versions without the writer,
  // so it opens no document trigger's quiet window.
  const providerOptions = apiKnowledgeProviderOptions(deps)

  app.post('/api/v1/knowledge/transfers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(LenientTransferBodySchema, request.body, reply)
    if (!body) return reply
    if (body.acknowledged !== true) {
      sendApiError(
        reply,
        400,
        'TRANSFER_NOT_ACKNOWLEDGED',
        'A transfer must acknowledge who will see the items in their new home',
      )
      return reply
    }
    TransferPagesBodySchema.parse({ ...body, acknowledged: true })

    const decision = await requireKnowledgePolicy(
      deps,
      actorContext,
      reply,
      'knowledge_page',
      body.operation === 'copy' ? 'create' : 'edit',
    )
    if (!decision) return reply

    const organizationId = actorContext.tenant.organizationId
    const viewer = await buildViewer(actorContext)
    const pageIds = Array.from(new Set(body.pageIds))

    // Source facts first, outside the transaction: they decide 404/403 and
    // nothing here writes, so a refused transfer never takes a tree lock.
    const sources = await prisma.knowledgePage.findMany({
      where: { id: { in: pageIds }, organizationId, deletedAt: null },
      select: { id: true, spaceId: true },
    })
    if (sources.length !== pageIds.length) {
      sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
      return reply
    }
    const sourceSpaceIds = Array.from(new Set(sources.map((page) => page.spaceId)))
    if (sourceSpaceIds.length > 1) {
      sendApiError(
        reply,
        400,
        'TRANSFER_MIXED_SOURCES',
        'Move or copy items from one root folder at a time',
      )
      return reply
    }
    const sourceSpaceId = sourceSpaceIds[0] as string
    const [sourceSpace, targetSpace] = await Promise.all([
      provider.getSpace(organizationId, sourceSpaceId),
      provider.getSpace(organizationId, body.target.spaceId),
    ])
    // Neither end may be in another team, and one that is reads as missing.
    if (
      !sourceSpace || !targetSpace
      || !isSpaceInViewerTeam(sourceSpace, viewer) || !isSpaceInViewerTeam(targetSpace, viewer)
    ) {
      sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
      return reply
    }
    // A copy only reads its source — a person with read access to a shared root
    // may take a copy home. A move removes items from it and needs write.
    if (body.operation === 'copy') {
      const subtree = await collectTransferSubtree(prisma, { organizationId, pageIds })
      for (const node of subtree) {
        const page = await provider.getPage(organizationId, node.id)
        if (!page || page.spaceId !== sourceSpaceId) {
          sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
          return reply
        }
        if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
      }
    } else if (!canWriteSpace(sourceSpace, viewer)) {
      sendApiError(reply, 403, 'POLICY_DENIED', 'You cannot remove items from this root folder')
      return reply
    }
    if (!canWriteSpace(targetSpace, viewer)) {
      sendApiError(
        reply,
        403,
        'TRANSFER_TARGET_NOT_WRITABLE',
        `You can't add items to ${targetSpace.name}.`,
      )
      return reply
    }
    if (body.target.taskId) {
      if (body.operation !== 'copy' || body.target.parentPageId !== null) {
        return sendApiError(reply, 400, 'TRANSFER_TASK_BOUND', 'Ticket copies belong at the project Documents root')
      }
      const admitted = await taskGate(request, reply, body.target.taskId)
      if (!admitted || admitted.actor.userId === null) return reply
      const task = await findAccessibleTask(prisma, admitted.actor, body.target.taskId)
      if (!task?.projectId || task.projectId !== targetSpace.projectId
        || !(await canModifyProject(prisma, admitted.actor, task.projectId))) {
        return sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
      }
    }
    if (targetSpace.id === sourceSpaceId) {
      sendApiError(
        reply,
        400,
        'TRANSFER_INTO_SELF',
        'Those items are already in that root folder.',
      )
      return reply
    }

    const transferId = randomUUID()
    const attribution = attributionFromActorContext(actorContext)
    let outcome: TransferOutcome
    try {
      outcome = await prisma.$transaction(async (tx) => runTransferTransaction(tx, {
        actorContext,
        attribution,
        fileService,
        organizationId,
        operation: body.operation,
        pageIds,
        parentPageId: body.target.parentPageId,
        taskId: body.target.taskId,
        providerOptions,
        sourceSpace,
        targetSpaceId: targetSpace.id,
        transferId,
      }), { timeout: 120_000 })
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_TRANSFER_FAILED',
        message: 'The transfer could not be completed',
        statusCode: 400,
      })
    }

    if (outcome.kind === 'refusal') {
      sendApiError(reply, outcome.status, outcome.code, outcome.message)
      return reply
    }

    if (outcome.kind === 'queued') {
      reply.code(202)
      return createApiResponse(TransferResultSchema.parse({
        status: 'queued',
        operation: body.operation,
        transferId,
        descendants: outcome.descendants,
      }))
    }

    if (outcome.kind === 'copy') {
      try {
        await finishTransferCopy(prisma, fileService, outcome)
      } catch (error) {
        if (sendFileServiceError(reply, error)) return reply
        return sendKnowledgeMutationError(request, reply, error, {
          code: 'KNOWLEDGE_TRANSFER_FAILED',
          message: 'The copy could not be completed',
          statusCode: 400,
        })
      }
    }

    for (const event of outcome.auditEvents) {
      await emitAuditEvent(prisma, {
        actorContext,
        action: event.action,
        resourceType: 'knowledge_page',
        resourceId: event.resourceId,
        outcome: 'success',
        metadata: event.metadata,
        ...requestIds(request),
      })
    }

    return createApiResponse(TransferResultSchema.parse({
      status: 'done',
      operation: body.operation,
      pages: outcome.pages,
      descendants: outcome.descendants,
      sharesEnded: outcome.sharesEnded,
    }))
  })

  app.get('/api/v1/knowledge/transfers/:transferId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(TransferParamsSchema, request.params, reply, 'params')
    if (!params) return reply

    const rows = await prisma.$queryRaw<JobStatusRow[]>(Prisma.sql`
      SELECT status, error_message, payload
      FROM queue_jobs
      WHERE idempotency_key = ${transferJobIdempotencyKey(params.transferId)}
      LIMIT 1
    `)
    const row = rows[0]
    const payload = row
      && row.payload
      && typeof row.payload === 'object'
      && !Array.isArray(row.payload)
      ? (row.payload as Record<string, unknown>)
      : undefined
    const payloadOrg = payload?.['organizationId']
    const authority = payload?.['authority'] && typeof payload['authority'] === 'object'
      && !Array.isArray(payload['authority'])
      ? (payload['authority'] as Record<string, unknown>)
      : undefined
    const origin = authority?.['origin'] && typeof authority['origin'] === 'object'
      && !Array.isArray(authority['origin'])
      ? (authority['origin'] as Record<string, unknown>)
      : undefined
    const originTenant = origin?.['tenant'] && typeof origin['tenant'] === 'object'
      && !Array.isArray(origin['tenant'])
      ? (origin['tenant'] as Record<string, unknown>)
      : undefined
    const payloadTeamId = typeof originTenant?.['teamId'] === 'string' ? originTenant['teamId'] : undefined
    const payloadActor = payload?.['actor'] && typeof payload['actor'] === 'object'
      && !Array.isArray(payload['actor'])
      ? (payload['actor'] as Record<string, unknown>)
      : undefined
    const payloadActorId = typeof payloadActor?.['actorId'] === 'string' ? payloadActor['actorId'] : undefined
    const callerTeamId = selectedTeamIdOf(actorContext.tenant)
    const teamMatches = !payloadTeamId || (isSelectedTeam(callerTeamId) && payloadTeamId === callerTeamId)
    const actorMatches = !payloadActorId
      || payloadActorId === actorContext.actor.actorId
      || isAdminActor(actorContext)
    // A transfer belonging to another tenant, team, or non-admin initiator is
    // indistinguishable here from one that never existed.
    if (!row || payloadOrg !== actorContext.tenant.organizationId || !teamMatches || !actorMatches) {
      sendApiError(reply, 404, 'TRANSFER_NOT_FOUND', 'Transfer not found')
      return reply
    }
    const progress = readJobProgress(row.payload)
    return createApiResponse(TransferStatusSchema.parse({
      transferId: params.transferId,
      operation: progress.operation,
      status: transferStatusFromJob(row.status),
      done: progress.done,
      total: progress.total,
      error: progress.error ?? row.error_message ?? null,
    }))
  })
}
