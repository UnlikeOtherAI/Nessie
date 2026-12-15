import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'

import { selectedTeamIdOf, teamOrOrganizationScope } from '@nessie/db'
import { parseAgentId, parseChannelId, parseTaskId } from '@nessie/schemas'
import { ApprovalRequestRecordSchema, ResolveApprovalBodySchema } from '../contracts/approvals.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  getApprovalRequest,
  getPendingApprovalCount,
  listApprovalRequests,
  resolveApprovalRequest,
} from '../services/approvals.js'
import type { RouteDeps } from './types.js'
import { lazyOutreachServices } from '../services/comms/outreach/create-services.js'
import { lazyClientRecordEffects } from '../services/comms/clients-record-effect.js'
import { applyPreparedDeepCrmDisplay, projectDeepCrmApprovalDisplays } from '../services/deepcrm-approval-display.js'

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
  FINANCE_REVIEW_REQUIRED: { code: 409, message: 'Review this proposal in Finance.' },
  OUTREACH_NOT_AUTHORIZED: { code: 403, message: 'A current channel manager must approve this batch.' },
  OUTREACH_RENDERING_STALE: { code: 409, message: 'Review the batch before sending it.' },
  OUTREACH_REVISION_CONFLICT: { code: 409, message: 'The batch changed; review it again.' },
  DOCUMENT_REVIEW_REQUIRED: { code: 409, message: 'Request publication again to review the current draft.' },
  PUBLICATION_CHANGED: { code: 409, message: 'This ticket draft changed or its work access ended. Prepare a new draft.' },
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

export const registerApprovalRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, realtimeHub, requireActorContext } = deps
  // An outreach batch's Send reads its audience and renders it as the presser. Its price is the
  // batch page's: no SMS runtime here, so a press shows texts as priced when sent.
  const effects = { outreach: lazyOutreachServices(deps, { logger: app.log, sms: null }),
    clientRecords: lazyClientRecordEffects(deps) }

  app.get('/api/v1/workflows/approvals', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = scalarQuery.parse(request.query)
    const result = await listApprovalRequests(prisma, actorContext, {
      status: query['status'],
      agentId: query['agentId'],
      channelId: query['channelId'],
      cursor: query['cursor'],
      direction: query['direction'] === 'backward' ? 'backward' : 'forward',
      limit: query['limit'] ? parseInt(query['limit'], 10) : undefined,
    })

    return { data: await projectDeepCrmApprovalDisplays(prisma,
      ApprovalRequestRecordSchema.array().parse(result.data), actorContext, deps), meta: result.meta }
  })

  app.get('/api/v1/workflows/approvals/pending/count', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const count = await getPendingApprovalCount(prisma, actorContext)
    return createApiResponse({ count })
  })

  app.get('/api/v1/workflows/approvals/:approvalId', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { approvalId } = routeParams(request.params, 'approvalId')
    const approval = await getApprovalRequest(prisma, approvalId, actorContext)
    if (!approval) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Approval request not found')
      return reply
    }

    return createApiResponse((await projectDeepCrmApprovalDisplays(prisma,
      [ApprovalRequestRecordSchema.parse(approval)], actorContext, deps))[0])
  })

  app.post('/api/v1/workflows/approvals/:approvalId/resolve', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { approvalId } = routeParams(request.params, 'approvalId')
    const body = parseInput(ResolveApprovalBodySchema, request.body, reply)
    if (!body) return reply

    const before = await getApprovalRequest(prisma, approvalId, actorContext)
    if (!before) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Approval request not found')
      return reply
    }
    const display = ApprovalRequestRecordSchema.parse((await projectDeepCrmApprovalDisplays(prisma,
      [ApprovalRequestRecordSchema.parse(before)], actorContext, deps))[0])

    const result = await resolveApprovalRequest(
      prisma,
      approvalId,
      actorContext,
      body.resolution,
      body.note,
      deps.humanAuthority,
      effects,
      body.outreachReview,
    )

    if (!result) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Approval request not found')
      return reply
    }

    const announce = (approval: NonNullable<typeof result.approval>, outcome: 'approved' | 'rejected' | 'expired') =>
      realtimeHub.publishWs(
        [
          teamOrOrganizationScope({
            organizationId: actorContext.tenant.organizationId, teamId: selectedTeamIdOf(actorContext.tenant),
          }),
          ...(approval.channelId
            ? [{ kind: 'channel' as const, channelId: parseChannelId(approval.channelId) }]
            : []),
        ],
        {
          data: {
            approvalId,
            taskId: parseTaskId(approval.taskId ?? '00000000-0000-4000-8000-000000000000'),
            ...(approval.agentId
              ? { agentId: parseAgentId(approval.agentId) }
              : {}),
            outcome,
            resolverId: actorContext.actor.actorId,
            resolvedAt: new Date().toISOString(),
          },
          event: 'approval.resolved',
        },
      )

    if ('error' in result && result.error) {
      const err = APPROVAL_RESOLVE_ERROR_MAP[result.error]
      const approval = result.approval
      const terminal = approval && approval.status !== 'pending' ? {
        status: approval.status,
        ...('documentPublicationOutcome' in approval ? { documentPublicationOutcome: approval.documentPublicationOutcome } : {}),
      } : undefined
      if (result.approval && (result.error === 'EXPIRED' || result.error === 'DOCUMENT_REVIEW_REQUIRED')) {
        await announce(result.approval, 'expired')
      }
      sendApiError(reply, err.code, result.error, err.message, undefined, terminal)
      return reply
    }

    await announce(result.approval, body.resolution)
    const resolved = ApprovalRequestRecordSchema.parse(result.approval)
    return createApiResponse(applyPreparedDeepCrmDisplay(resolved, display))
  })
}
