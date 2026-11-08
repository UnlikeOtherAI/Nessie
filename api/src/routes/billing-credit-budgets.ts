import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getUoaBillingCapability } from '../services/uoa-billing-capability.js'
import {
  listHeldRunCreditBudgets,
  retryHeldRunCreditBudget,
} from '../services/held-run-credit-budgets.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import {
  deleteUoaCreditBudget,
  listUoaCreditBudgets,
  putUoaCreditBudget,
} from '../services/uoa-credit-budgets.js'
import type { RouteDeps } from './types.js'

const ScopeId = z.string().uuid()
const BudgetBody = z.object({
  scope_type: z.enum(['organization', 'team', 'project', 'run']),
  scope_id: ScopeId.optional(),
  period: z.enum(['weekly', 'monthly', 'yearly', 'per_run']),
  mode: z.enum(['off', 'warn', 'enforce', 'degrade', 'unlimited']),
  limit_credits: z.string().regex(/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/).nullable(),
  warn_threshold_percent: z.number().int().min(0).max(100),
  degrade_model: z.string().max(256).nullable(),
  degrade_provider: z.string().max(256).nullable(),
  expected_version: z.number().int().positive().nullable().optional(),
}).strict().superRefine((body, context) => {
  if ((body.scope_type === 'project' || body.scope_type === 'run') && !body.scope_id) {
    context.addIssue({ code: 'custom', message: 'Native budget scope is required.' })
  }
  if ((body.scope_type === 'organization' || body.scope_type === 'team') && body.scope_id) {
    context.addIssue({ code: 'custom', message: 'The selected billing scope is server-bound.' })
  }
})
const DeleteBody = z.object({ expected_version: z.number().int().positive() }).strict()
const PolicyParams = z.object({ policyId: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/) }).strict()
const HeldRunParams = z.object({ runId: z.string().uuid() }).strict()

const selectedBudgetScope = (capability: Awaited<ReturnType<typeof getUoaBillingCapability>>) => {
  if (!capability.scope.teamId) {
    throw new UoaBillingError('UOA_BILLING_FORBIDDEN', 'Run budgets require a selected team.', 403)
  }
  return { organizationId: capability.scope.organisationId, teamId: capability.scope.teamId }
}

const sendError = (reply: FastifyReply, error: unknown): FastifyReply | null => {
  if (!(error instanceof UoaBillingError)) return null
  sendApiError(reply, error.statusCode, error.code, error.message)
  return reply
}

export const registerBillingCreditBudgetRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  const { prisma, requireActorContext } = deps
  const requireManager = async (actor: Parameters<typeof getUoaBillingCapability>[1]) => {
    const capability = await getUoaBillingCapability(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
    if (!capability.canManageBilling) {
      throw new UoaBillingError('UOA_BILLING_FORBIDDEN',
        'Credit budgets require a current billing manager.', 403)
    }
  }

  app.get('/api/billing/credit-budgets', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    try {
      await getUoaBillingCapability(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await listUoaCreditBudgets(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver }))
    } catch (error) {
      const response = sendError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.get('/api/billing/credit-budgets/held-runs', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    try {
      const capability = await getUoaBillingCapability(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await listHeldRunCreditBudgets(prisma, actor, selectedBudgetScope(capability),
        capability.scope.userId, capability.canManageBilling))
    } catch (error) {
      const response = sendError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post('/api/billing/credit-budgets/held-runs/:runId/retry', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(HeldRunParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      const capability = await getUoaBillingCapability(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await retryHeldRunCreditBudget(prisma, actor, selectedBudgetScope(capability),
        params.runId, capability.scope.userId, capability.canManageBilling))
    } catch (error) {
      const response = sendError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.put('/api/billing/credit-budgets', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const body = parseInput(BudgetBody, request.body, reply)
    if (!body) return reply
    try {
      const capability = await getUoaBillingCapability(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await putUoaCreditBudget(prisma, actor, body, capability,
        { assuranceResolver: deps.uoaAssuranceResolver }))
    } catch (error) {
      const response = sendError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.delete('/api/billing/credit-budgets/:policyId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(PolicyParams, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(DeleteBody, request.body, reply)
    if (!body) return reply
    try {
      await requireManager(actor)
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await deleteUoaCreditBudget(
        prisma, actor, params.policyId, body.expected_version, { assuranceResolver: deps.uoaAssuranceResolver }))
    } catch (error) {
      const response = sendError(reply, error)
      if (response) return response
      throw error
    }
  })
}
