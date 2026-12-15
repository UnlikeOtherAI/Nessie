import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { currentStorageUsageBytes } from '@nessie/runtime'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const QuotaBody = z.object({
  scopeType: z.enum(['organization', 'team', 'project']),
  scopeId: z.string().uuid().optional(),
  limitBytes: z.string().regex(/^(?:0|[1-9]\d*)$/).nullable(),
}).strict()

export const registerStorageQuotaRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps
  const scopes = async (organizationId: string, teamId: string) => {
    const projects = await prisma.project.findMany({
      where: { organizationId, teamId, deletedAt: null },
      select: { id: true, name: true },
    })
    return [
      { scopeType: 'organization' as const, scopeId: organizationId, name: 'Organisation' },
      { scopeType: 'team' as const, scopeId: teamId, name: 'Selected team' },
      ...projects.map((project) => ({ scopeType: 'project' as const,
        scopeId: project.id, name: project.name })),
    ]
  }

  app.get('/api/v1/billing-platform/storage/quotas', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    if (!requireOrgAdmin(actor, reply)) return reply
    const teamId = selectedTeamIdOf(actor.tenant)
    if (!teamId) return sendApiError(reply, 403, 'TEAM_REQUIRED', 'Select a team first.')
    const rows = await scopes(actor.tenant.organizationId, teamId)
    const budgets = await prisma.budget.findMany({ where: {
      organizationId: actor.tenant.organizationId,
      OR: rows.map((row) => ({ scopeType: row.scopeType, scopeId: row.scopeId })),
    }, select: { scopeType: true, scopeId: true, storageLimitBytes: true } })
    const quotas = await Promise.all(rows.map(async (row) => ({
      ...row,
      limitBytes: budgets.find((budget) => budget.scopeType === row.scopeType
        && budget.scopeId === row.scopeId)?.storageLimitBytes?.toString() ?? null,
      usedBytes: (await currentStorageUsageBytes(prisma, {
        organizationId: actor.tenant.organizationId,
        ...(row.scopeType === 'team' ? { teamId: row.scopeId } : {}),
        ...(row.scopeType === 'project' ? { projectId: row.scopeId } : {}),
      })).toString(),
    })))
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse({ quotas })
  })

  app.put('/api/v1/billing-platform/storage/quotas', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    if (!requireOrgAdmin(actor, reply)) return reply
    const body = parseInput(QuotaBody, request.body, reply)
    if (!body) return reply
    const teamId = selectedTeamIdOf(actor.tenant)
    if (!teamId) return sendApiError(reply, 403, 'TEAM_REQUIRED', 'Select a team first.')
    const rows = await scopes(actor.tenant.organizationId, teamId)
    const allowed = rows.find((row) => row.scopeType === body.scopeType
      && (body.scopeType !== 'project' || row.scopeId === body.scopeId))
    if (!allowed || (body.scopeType !== 'project' && body.scopeId)) {
      return sendApiError(reply, 403, 'INVALID_SCOPE', 'This storage scope is outside the selected team.')
    }
    const limit = body.limitBytes === null ? null : BigInt(body.limitBytes)
    if (limit !== null && limit > BigInt(Number.MAX_SAFE_INTEGER)) {
      return sendApiError(reply, 400, 'INVALID_INPUT', 'The storage limit is too large.')
    }
    await prisma.budget.upsert({
      where: { scopeType_scopeId: { scopeType: allowed.scopeType, scopeId: allowed.scopeId } },
      create: { organizationId: actor.tenant.organizationId,
        scopeType: allowed.scopeType, scopeId: allowed.scopeId, storageLimitBytes: limit },
      update: { storageLimitBytes: limit },
    })
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse({ scopeType: allowed.scopeType, scopeId: allowed.scopeId,
      limitBytes: body.limitBytes })
  })
}
