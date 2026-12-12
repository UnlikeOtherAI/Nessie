import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { parseAgentId, parseChannelId, parseTaskId } from '@nessie/schemas'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseRequest, sendApiError } from '../../../platform/http.js'
import { ApprovalRequestRecordSchema, ResolveApprovalBodySchema } from '../contracts/approvals.js'
import type { WorkflowsSectionDeps } from '../deps.js'
import {
  getApprovalRequest,
  getPendingApprovalCount,
  listApprovalRequests,
  resolveApprovalRequest,
} from '../services/approvals.js'

export type ApprovalRoutesDeps = Pick<
  WorkflowsSectionDeps,
  'prisma' | 'realtimeHub' | 'requireActorContext'
>

const ApprovalIdParamsSchema = z.object({ approvalId: NonEmptyStringSchema })
const ListApprovalsQuerySchema = z.object({
  status: z.string().optional(),
  agentId: z.string().optional(),
  channelId: z.string().optional(),
  cursor: z.string().optional(),
  direction: z.string().optional(),
  limit: z.string().optional(),
})

/**
 * Keyed by the service's own error union (`Extract<...>['error']`) rather
 * than a hand-copied list of strings: a new refusal `resolveApprovalRequest`
 * returns and this map does not cover is a compile error, not a silent
 * "Unknown error" 400 at runtime (see FO1-11).
 */
type ApprovalResolveErrorCode = Extract<
  Awaited<ReturnType<typeof resolveApprovalRequest>>,
  { error: string }
>['error']

const APPROVAL_RESOLVE_ERROR_MAP: Record<ApprovalResolveErrorCode, { code: number; message: string }> = {
  ALREADY_RESOLVED: { code: 409, message: 'Approval already resolved' },
  SELF_APPROVAL: { code: 403, message: 'Cannot approve your own request' },
  // The strongest refusal on this surface: an approval pinned to a specific
  // person cannot be resolved by anyone else, even another owner — a 403,
  // not the generic 400 it used to fall through to.
  APPROVER_REQUIRED: { code: 403, message: 'Only the named approver may resolve this request' },
  EXPIRED: { code: 410, message: 'Approval request has expired' },
  ROLE_REQUIRED: { code: 403, message: 'You do not have the required approver role' },
  RUN_NOT_WAITING: { code: 409, message: 'Approval is not ready to resolve' },
  // A DeepCRM card's continuation is signed as whoever presses, so DeepCRM's
  // own rules decide who may: approvals.md → "Who may press". A 403, not a
  // 401: the admin's client reads any 401 as its own session expiring.
  DEEPCRM_SIGN_IN_REQUIRED: {
    code: 403,
    message: 'Sign in with UnlikeOtherAI in this team to answer this.',
  },
  DEEPCRM_APPROVER_MUST_DIFFER: {
    code: 403,
    message: 'You asked for this change; a different team admin or owner must approve it.',
  },
  DEEPCRM_APPROVER_ROLE_REQUIRED: {
    code: 403,
    message: 'A team admin or owner approves this, and only a team owner approves an owner-only change.',
  },
}

export const registerApprovalRoutes = (app: FastifyInstance, deps: ApprovalRoutesDeps): void => {
  const { prisma, realtimeHub, requireActorContext } = deps

  app.get('/approvals', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const parsed = parseRequest({ query: ListApprovalsQuerySchema }, request, reply)
    if (!parsed) return reply
    const { query } = parsed
    const result = await listApprovalRequests(prisma, actorContext, {
      status: query.status,
      agentId: query.agentId,
      channelId: query.channelId,
      cursor: query.cursor,
      direction: query.direction === 'backward' ? 'backward' : 'forward',
      limit: query.limit ? parseInt(query.limit, 10) : undefined,
    })

    return createApiResponse(ApprovalRequestRecordSchema.array().parse(result.data), result.meta)
  })

  app.get('/approvals/pending/count', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const count = await getPendingApprovalCount(prisma, actorContext)
    return createApiResponse({ count })
  })

  app.get('/approvals/:approvalId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const parsed = parseRequest({ params: ApprovalIdParamsSchema }, request, reply)
    if (!parsed) return reply
    const { approvalId } = parsed.params
    const approval = await getApprovalRequest(prisma, approvalId, actorContext)
    if (!approval) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Approval request not found')
      return reply
    }

    return createApiResponse(ApprovalRequestRecordSchema.parse(approval))
  })

  app.post('/approvals/:approvalId/resolve', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const parsed = parseRequest(
      { params: ApprovalIdParamsSchema, body: ResolveApprovalBodySchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { approvalId } = parsed.params
    const { body } = parsed

    const result = await resolveApprovalRequest(
      prisma,
      approvalId,
      actorContext,
      body.resolution,
      body.note,
    )

    if (!result) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Approval request not found')
      return reply
    }

    if ('error' in result && result.error) {
      const err = APPROVAL_RESOLVE_ERROR_MAP[result.error]
      sendApiError(reply, err.code, result.error, err.message)
      return reply
    }

    // Publish WS event for approval resolution
    await realtimeHub.publishWs(
      [
        { kind: 'organization', organizationId: actorContext.tenant.organizationId },
        ...(result.approval.channelId
          ? [{ kind: 'channel' as const, channelId: parseChannelId(result.approval.channelId) }]
          : []),
      ],
      {
        data: {
          approvalId,
          taskId: parseTaskId(result.approval.taskId ?? '00000000-0000-4000-8000-000000000000'),
          ...(result.approval.agentId
            ? { agentId: parseAgentId(result.approval.agentId) }
            : {}),
          outcome: body.resolution,
          resolverId: actorContext.actor.actorId,
          resolvedAt: new Date().toISOString(),
        },
        event: 'approval.resolved',
      },
    )

    return createApiResponse(ApprovalRequestRecordSchema.parse(result.approval))
  })
}
