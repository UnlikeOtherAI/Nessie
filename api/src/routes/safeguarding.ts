import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import {
  SafeguardingCaseConversationSchema,
  SafeguardingCaseDetailSchema,
  SafeguardingCaseListSchema,
  SafeguardingCaseStatusSchema,
  SafeguardingDecisionBodySchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  SafeguardingAccessError,
  SafeguardingCaseDecidedError,
  decideSafeguardingCase,
  getSafeguardingCase,
  listSafeguardingCases,
  readSafeguardingCaseConversation,
} from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { requireOutsideSafeguardingReviewer } from '../services/safeguarding-reviewer.js'
import { readCurrentUoaTeamDirectory, type UoaDirectoryRefreshDeps } from '../services/uoa-directory-refresh.js'
import type { RouteDeps } from './types.js'

/**
 * Super users › Safeguarding (docs/standards/safeguarding-review.md → "The
 * reviewers' page"). Every route asks, from the database and for a human
 * actor, that the reader is a platform super user who also holds the
 * safeguarding flag; an organisation's owner or admin, a team admin and a super
 * user without the flag are refused alike. A case in an organisation the
 * reviewer belongs to is not found. Every view, read and decision is recorded
 * on the case. Answers are never cached.
 *
 * - `GET /api/safeguarding/cases?status=open|decided`
 * - `GET /api/safeguarding/cases/:caseId`
 * - `GET /api/safeguarding/cases/:caseId/conversation`
 * - `POST /api/safeguarding/cases/:caseId/decision`
 */

type SafeguardingRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext'>
  & Partial<Pick<RouteDeps, 'uoaAssuranceResolver'>>

const QuerySchema = z.object({ status: SafeguardingCaseStatusSchema.default('open') }).strict()
const CaseParamsSchema = z.object({ caseId: z.string().uuid() }).strict()

export const registerSafeguardingRoutes = (
  app: FastifyInstance,
  deps: SafeguardingRouteDeps,
  directoryDeps: UoaDirectoryRefreshDeps = {},
): void => {
  const { prisma } = deps
  const reviewerDirectoryDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...directoryDeps }

  /** The reviewer, or null once the reply has said why not. */
  const reviewerOf = async (actor: AuthorizedActionContext, reply: FastifyReply, request: FastifyRequest) => {
    try {
      return await requireOutsideSafeguardingReviewer(prisma, actor,
        (identity) => readCurrentUoaTeamDirectory(identity, reviewerDirectoryDeps))
    } catch (error) {
      if (error instanceof SafeguardingAccessError) {
        sendApiError(reply, 403, error.code, error.message)
        return null
      }
      if (error instanceof UoaOrgRequestRejectedError || error instanceof UoaOrgRequestUnavailableError) {
        // Without the reviewer's own organisations nobody can tell whether a case is theirs.
        request.log.warn({ err: error }, 'safeguarding reviewer directory unavailable')
        sendApiError(reply, 503, 'UOA_DIRECTORY_UNAVAILABLE', "Your organisations can't be checked right now. Try again shortly.")
        return null
      }
      throw error
    }
  }

  const handle = async <T>(reply: FastifyReply, work: () => Promise<T>) => {
    reply.header('cache-control', 'private, no-store')
    try {
      return await work()
    } catch (error) {
      if (error instanceof SafeguardingAccessError) {
        sendApiError(reply, error.code === 'SAFEGUARDING_CASE_NOT_FOUND' ? 404 : 403, error.code, error.message)
        return reply
      }
      if (error instanceof SafeguardingCaseDecidedError) {
        sendApiError(reply, 409, 'SAFEGUARDING_CASE_DECIDED', error.message)
        return reply
      }
      throw error
    }
  }

  app.get('/api/safeguarding/cases', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const reviewer = await reviewerOf(actor, reply, request)
    if (!reviewer) return reply
    const query = parseInput(QuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    return handle(reply, async () => createApiResponse(
      SafeguardingCaseListSchema.parse(await listSafeguardingCases(prisma, reviewer, query.status))))
  })

  app.get('/api/safeguarding/cases/:caseId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const reviewer = await reviewerOf(actor, reply, request)
    if (!reviewer) return reply
    const params = parseInput(CaseParamsSchema, request.params, reply)
    if (!params) return reply
    return handle(reply, async () => createApiResponse(
      SafeguardingCaseDetailSchema.parse(await getSafeguardingCase(prisma, reviewer, params.caseId))))
  })

  app.get('/api/safeguarding/cases/:caseId/conversation', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const reviewer = await reviewerOf(actor, reply, request)
    if (!reviewer) return reply
    const params = parseInput(CaseParamsSchema, request.params, reply)
    if (!params) return reply
    return handle(reply, async () => createApiResponse(SafeguardingCaseConversationSchema.parse(
      await readSafeguardingCaseConversation(prisma, reviewer, params.caseId))))
  })

  app.post('/api/safeguarding/cases/:caseId/decision', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const reviewer = await reviewerOf(actor, reply, request)
    if (!reviewer) return reply
    const params = parseInput(CaseParamsSchema, request.params, reply)
    if (!params) return reply
    const body = parseInput(SafeguardingDecisionBodySchema, request.body, reply)
    if (!body) return reply
    return handle(reply, async () => createApiResponse(
      SafeguardingCaseDetailSchema.parse(await decideSafeguardingCase(prisma, reviewer, params.caseId, body))))
  })
}
