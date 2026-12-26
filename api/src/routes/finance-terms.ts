import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { isSelectedTeam } from '@nessie/db'
import { z } from 'zod'
import { isAdminActor } from '@nessie/schemas'
import { AcceptFinanceTermsRequestSchema } from '@nessie/schemas/finance-terms'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  acceptFinanceTerms,
  FinanceTermsError,
  getFinanceTermsStatus,
  listFinanceTermsAcceptances,
} from '../services/finance-terms/service.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'

const TERMS_BASE = '/api/v1/finance/terms'

const StatusQuerySchema = z.object({
  locale: z.string().trim().min(2).max(32).optional(),
}).strict()

const AcceptancesQuerySchema = z.object({
  userId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
}).strict()

const applyPrivateHeaders = (reply: FastifyReply) => {
  reply.header('Cache-Control', 'private, no-store')
  reply.header('X-Content-Type-Options', 'nosniff')
}

const headerString = (value: string | string[] | undefined): string | undefined => {
  if (Array.isArray(value)) return value.join(', ').trim() || undefined
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

const requireAuthenticatedHuman = (
  deps: RouteDeps,
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  applyPrivateHeaders(reply)
  const actor = deps.requireActorContext(request, reply)
  if (!actor || !deps.requireUserActor(actor, reply)) return null
  return actor
}

export function registerFinanceTermsRoutes(app: FastifyInstance, deps: RouteDeps) {
  app.get(`${TERMS_BASE}/status`, async (request, reply) => {
    const actor = requireAuthenticatedHuman(deps, request, reply)
    if (!actor) return reply
    const query = parseInput(StatusQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const status = await getFinanceTermsStatus(deps.prisma, {
      organizationId: actor.tenant.organizationId,
      userId: actor.actor.actorId,
      locale: query.locale ?? headerString(request.headers['accept-language']),
    })
    return createApiResponse(status)
  })

  app.post(`${TERMS_BASE}/accept`, async (request, reply) => {
    const actor = requireAuthenticatedHuman(deps, request, reply)
    if (!actor) return reply
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const body = parseInput(AcceptFinanceTermsRequestSchema, request.body, reply)
    if (!body) return reply

    try {
      const accepted = await acceptFinanceTerms(deps.prisma, {
        organizationId: actor.tenant.organizationId,
        teamId: actor.tenant.teamId ?? null,
        userId: actor.actor.actorId,
        actorRole: actor.actor.roles?.[0] ?? null,
        termsVersion: body.termsVersion,
        termsLanguage: body.termsLanguage,
        termsContentSha256: body.termsContentSha256,
        uiLocale: body.uiLocale,
        clientTimezone: body.clientTimezone,
        surface: body.surface,
        pageUrl: body.pageUrl ?? null,
        scrolledToEnd: body.scrolledToEnd,
        ipAddress: request.ip || 'unknown',
        userAgent: headerString(request.headers['user-agent']) ?? 'unknown',
        acceptLanguage: headerString(request.headers['accept-language']) ?? null,
        clientMetadata: body.clientMetadata,
        acknowledgements: body.acknowledgements,
      })
      return reply.code(201).send(createApiResponse(accepted))
    } catch (error) {
      if (error instanceof FinanceTermsError) {
        if (error.code === 'version_mismatch') {
          return sendApiError(reply, 400, 'FINANCE_TERMS_VERSION_MISMATCH', error.message, 'termsVersion')
        }
        if (error.code === 'content_hash_mismatch') {
          return sendApiError(reply, 400, 'FINANCE_TERMS_CONTENT_MISMATCH', error.message, 'termsContentSha256')
        }
        if (error.code === 'acknowledgements_incomplete') {
          return sendApiError(reply, 400, 'FINANCE_TERMS_INCOMPLETE', error.message, 'acknowledgements')
        }
        if (error.code === 'user_not_found') {
          return sendApiError(reply, 404, 'USER_NOT_FOUND', error.message)
        }
      }
      throw error
    }
  })

  app.get(`${TERMS_BASE}/acceptances`, async (request, reply) => {
    const actor = requireAuthenticatedHuman(deps, request, reply)
    if (!actor) return reply
    const user = await deps.prisma.user.findUnique({
      where: { id: actor.actor.actorId },
      select: { superAdmin: true },
    })
    const isSuperAdmin = Boolean(user?.superAdmin)
    const allowed = isAdminActor(actor) || isSuperAdmin
    if (!allowed) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Owner, admin, or super-admin access required')
    }
    const query = parseInput(AcceptancesQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const list = await listFinanceTermsAcceptances(deps.prisma, {
      organizationId: actor.tenant.organizationId,
      ...(!isSuperAdmin && isSelectedTeam(actor.tenant.teamId) ? { teamId: actor.tenant.teamId } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
      includeSecurityHeaders: isSuperAdmin,
    })
    return createApiResponse(list)
  })
}
