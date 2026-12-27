import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { ApprovalRequestRecordSchema, ResolveApprovalBodySchema } from '../contracts/approvals.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  getApprovalRequest,
  getPendingApprovalCount,
  listApprovalRequests,
  resolveApprovalRequest,
} from '../services/approvals.js'
import type { RouteDeps } from './types.js'
import { applyPreparedDeepCrmDisplay, projectDeepCrmApprovalDisplays } from '../services/deepcrm-approval-display.js'

import { APPROVAL_RESOLVE_ERROR_MAP } from '../services/approval-resolve-errors.js'
import { announceApprovalResolution, approvalEffects } from '../services/approval-resolution-runtime.js'

const approvalListQuery = scalarQuery.and(z.object({ todoTemplateId: z.string().uuid().optional() }))

export const registerApprovalRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, realtimeHub, requireActorContext } = deps
  const effects = approvalEffects(deps, app.log)

  app.get('/api/v1/workflows/approvals', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(approvalListQuery, request.query, reply, 'query')
    if (!query) return reply
    const result = await listApprovalRequests(prisma, actorContext, {
      status: query['status'],
      agentId: query['agentId'],
      todoTemplateId: query.todoTemplateId,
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


    if ('error' in result && result.error) {
      const err = APPROVAL_RESOLVE_ERROR_MAP[result.error]
      const approval = result.approval
      const terminal = approval && approval.status !== 'pending' ? {
        status: approval.status,
        ...('documentPublicationOutcome' in approval ? { documentPublicationOutcome: approval.documentPublicationOutcome } : {}),
      } : undefined
      if (result.expiredNow) {
        await announceApprovalResolution(realtimeHub, actorContext, result.approval, 'expired')
      }
      sendApiError(reply, err.code, result.error, err.message, undefined, terminal)
      return reply
    }

    await announceApprovalResolution(realtimeHub, actorContext, result.approval, body.resolution)
    const resolved = ApprovalRequestRecordSchema.parse(result.approval)
    return createApiResponse(applyPreparedDeepCrmDisplay(resolved, display))
  })
}
