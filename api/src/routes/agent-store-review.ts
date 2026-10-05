import { attributionFromActorContext } from '@nessie/runtime'
import {
  AgentStoreReviewDecisionBodySchema,
  AgentStoreReviewListResponseSchema,
  AgentStoreReviewStatusSchema,
  AgentStoreSubmissionDetailSchema,
  AgentStoreSubmissionItemDetailSchema,
} from '@nessie/schemas'
import {
  decideSubmission,
  getSubmission,
  listSubmissions,
  readSubmissionItem,
  resolveSubmissionAvatar,
  type AgentStoreDeps,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { actorAndParams, handle } from './agent-store.js'
import { requestIds } from './knowledge-base-access.js'
import type { RouteDeps } from './types.js'
import { sendAttachmentDownload } from './uploads.js'

/**
 * Reviewing public submissions — super-admins only
 * (docs/plans/2026-10-05-agent-store/02-preparation-and-checks.md → "The
 * super-admin review"). The route guard reads `User.superAdmin`, and every
 * service behind it reads it again; nothing a reviewer reads carries an
 * original text.
 */

const QuerySchema = z.object({ status: AgentStoreReviewStatusSchema.default('waiting') }).strict()
const VersionParamsSchema = z.object({ versionId: z.string().uuid() }).strict()
const ItemParamsSchema = z.object({ itemId: z.string().uuid(), versionId: z.string().uuid() }).strict()

const AUDIT_ACTION = {
  approve: 'agent_listing.approved',
  reject: 'agent_listing.rejected',
  request_changes: 'agent_listing.changes_requested',
} as const

export const registerAgentStoreReviewRoutes = (app: FastifyInstance, deps: RouteDeps, store: AgentStoreDeps): void => {
  const { prisma } = deps

  /** The actor, the parsed path, and the super-admin guard, or null once the reply said why not. */
  const reviewer = async <TParams>(
    request: FastifyRequest,
    reply: FastifyReply,
    schema: z.ZodType<TParams, z.ZodTypeDef, unknown>,
  ) => {
    const input = actorAndParams(deps, request, reply, schema)
    if (!input) return null
    return (await deps.requireSuperAdmin(input.actor, reply)) ? input : null
  }

  app.get('/api/agent-store/review', async (request, reply) => {
    const input = await reviewer(request, reply, z.object({}).strict())
    if (!input) return reply
    const query = parseInput(QuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    return handle(reply, async () => createApiResponse(
      AgentStoreReviewListResponseSchema.parse(await listSubmissions(prisma, input.actor, query.status)),
    ))
  })

  app.get('/api/agent-store/review/:versionId', async (request, reply) => {
    const input = await reviewer(request, reply, VersionParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(
      AgentStoreSubmissionDetailSchema.parse(await getSubmission(prisma, store, input.actor, input.params.versionId)),
    ))
  })

  app.get('/api/agent-store/review/:versionId/items/:itemId', async (request, reply) => {
    const input = await reviewer(request, reply, ItemParamsSchema)
    if (!input) return reply
    return handle(reply, async () => createApiResponse(AgentStoreSubmissionItemDetailSchema.parse(
      await readSubmissionItem(prisma, input.actor, input.params.versionId, input.params.itemId),
    )))
  })

  // The submission's picture: a reviewer sees it before any listing carries it.
  app.get('/api/agent-store/review/:versionId/avatar', async (request, reply) => {
    const startedAt = Date.now()
    const input = await reviewer(request, reply, VersionParamsSchema)
    if (!input) return reply
    return handle(reply, async () => {
      const picture = await resolveSubmissionAvatar(prisma, input.actor, input.params.versionId)
      const download = picture
        ? await deps.fileService.openDownload(picture.attachmentId, picture.organizationId)
        : null
      if (!download) {
        sendApiError(reply, 404, 'AGENT_STORE_VERSION_NOT_FOUND', 'This submission has no picture')
        return reply
      }
      return sendAttachmentDownload(request, reply, {
        ...download, attachment: { ...download.attachment, filename: 'agent-picture' },
      }, {
        attribution: attributionFromActorContext(input.actor),
        prisma,
        source: 'api.agent_store.review_avatar',
        startedAt,
      })
    })
  })

  app.post('/api/agent-store/review/:versionId/decision', async (request, reply) => {
    const input = await reviewer(request, reply, VersionParamsSchema)
    if (!input) return reply
    const body = parseInput(AgentStoreReviewDecisionBodySchema, request.body, reply)
    if (!body) return reply
    return handle(reply, async () => {
      const decided = await decideSubmission(prisma, input.actor, input.params.versionId, body)
      await emitAuditEvent(prisma, {
        action: AUDIT_ACTION[decided.decision],
        actorContext: input.actor,
        metadata: { audience: decided.audience, number: decided.number, versionId: decided.versionId },
        outcome: 'success',
        resourceId: decided.listingId,
        resourceType: 'agent_listing',
        ...requestIds(request),
      })
      return reply.code(204).send()
    })
  })
}
