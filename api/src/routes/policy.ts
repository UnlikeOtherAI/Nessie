import { routeParams, scalarQuery } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { FINANCE_CASH_RECOVERY_RESOURCE as recovery } from '@nessie/schemas/finance-cash-recovery'
import type { AuthorizedActionContext } from '@nessie/schemas'

import {
  AddPolicyBindingBodySchema,
  CreatePolicyRuleBodySchema,
  PolicyCheckBodySchema,
  UpdatePolicyRuleBodySchema,
} from '../contracts/policy.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { isPayrollResource, payrollResources, payrollRuleAction, supportedPayrollConditions } from '../services/finance-payroll/policy.js'
import { emitAuditEvent } from '../services/audit.js'
import { checkPolicy, getEffectivePolicy } from '../services/policy.js'
import {
  addPolicyBinding,
  createPolicyRule,
  deletePolicyRule,
  listPolicyRules,
  PolicyRuleError,
  removePolicyBinding,
  updatePolicyRule,
} from '../services/policy-rules.js'
import type { RouteDeps } from './types.js'

export const registerPolicyRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireSuperAdmin } = deps
  const mayManageTeamRule = async (actor: AuthorizedActionContext, reply: FastifyReply,
    target: { id: string } | { bindingId: string }, conditions?: unknown) => {
    const rule = await prisma.policyRule.findFirst({ where: {
      organizationId: actor.tenant.organizationId, resourceType: { in: [recovery, ...payrollResources] },
      ...('id' in target ? { id: target.id } : { bindings: { some: { id: target.bindingId } } }),
    }, select: { scope: true, scopeId: true, resourceType: true } })
    if (!rule) return true
    if (rule.scope === 'team' && rule.scopeId === actor.tenant.teamId && !actor.actionContext.agentCredentialId) {
      if (!isPayrollResource(rule.resourceType) || supportedPayrollConditions(conditions)) return true
      sendApiError(reply, 400, 'VALIDATION_ERROR', 'Unsupported payroll policy condition')
      return false
    }
    sendApiError(reply, 404, 'NOT_FOUND', 'Policy rule not found')
    return false
  }

  const sendPolicyRuleError = (reply: FastifyReply, error: unknown): boolean => {
    if (error instanceof PolicyRuleError) {
      sendApiError(reply, error.httpStatus, error.code, error.message)
      return true
    }
    return false
  }

  app.get('/api/v1/workflows/policy/effective', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const result = await getEffectivePolicy(prisma, actorContext)
    return createApiResponse(result)
  })

  app.post('/api/v1/workflows/policy/check', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const body = parseInput(PolicyCheckBodySchema, request.body, reply)
    if (!body) return reply

    const decision = await checkPolicy(prisma, actorContext, body.resourceType, body.action)

    return createApiResponse(decision)
  })

  app.get('/api/v1/workflows/policy/rules', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!await requireSuperAdmin(actorContext, reply)) return reply

    const query = scalarQuery.parse(request.query)
    type ListPolicyRulesFilters = Parameters<typeof listPolicyRules>[2]
    const result = await listPolicyRules(prisma, actorContext.tenant.organizationId, {
      scope: query['scope'] as ListPolicyRulesFilters extends { scope?: infer S } ? S : never,
      scopeId: query['scopeId'],
      financeRecoveryTeamId: actorContext.tenant.teamId ?? null,
      resourceType:
        query['resourceType'] as ListPolicyRulesFilters extends { resourceType?: infer R }
          ? R
          : never,
      cursor: query['cursor'],
      direction: query['direction'] === 'backward' ? 'backward' : 'forward',
      limit: query['limit'] ? parseInt(query['limit'], 10) : undefined,
    })

    return { data: result.data, meta: result.meta }
  })

  app.post('/api/v1/workflows/policy/rules', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!await requireSuperAdmin(actorContext, reply)) return reply

    const body = parseInput(CreatePolicyRuleBodySchema, request.body, reply)
    if (!body) return reply
    if (isPayrollResource(body.resourceType)) {
      if (body.scope !== 'team' || body.scopeId !== actorContext.tenant.teamId || actorContext.actionContext.agentCredentialId)
        return sendApiError(reply, 403, 'FORBIDDEN', 'Payroll rules belong to the selected team')
      if (!payrollRuleAction(body.resourceType, body.action) || !supportedPayrollConditions(body.conditions))
        return sendApiError(reply, 400, 'VALIDATION_ERROR', 'Unsupported payroll policy rule')
    }
    if (body.resourceType === recovery && (body.action !== 'view' || body.scope !== 'team'
      || body.scopeId !== actorContext.tenant.teamId || actorContext.actionContext.agentCredentialId))
      return sendApiError(reply, 403, 'FORBIDDEN', 'Recovery rules belong to the selected team')

    const rule = await createPolicyRule(prisma, {
      organizationId: actorContext.tenant.organizationId,
      scope: body.scope,
      scopeId: body.scopeId,
      resourceType: body.resourceType,
      action: body.action,
      effect: body.effect,
      priority: body.priority,
      conditions: body.conditions,
      createdBy: actorContext.actor.actorId,
      bindings: body.bindings,
    })

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'policy.created',
      resourceType: 'policy',
      resourceId: rule.id,
      outcome: 'success',
    })

    return reply.code(201).send(createApiResponse(rule))
  })

  app.put('/api/v1/workflows/policy/rules/:ruleId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!await requireSuperAdmin(actorContext, reply)) return reply

    const { ruleId } = routeParams(request.params, 'ruleId')
    const body = parseInput(UpdatePolicyRuleBodySchema, request.body, reply)
    if (!body) return reply
    if (!await mayManageTeamRule(actorContext, reply, { id: ruleId }, body.conditions)) return reply

    const rule = await updatePolicyRule(prisma, ruleId, actorContext.tenant.organizationId, {
      effect: body.effect,
      priority: body.priority,
      conditions: body.conditions,
    })

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'policy.updated',
      resourceType: 'policy',
      resourceId: ruleId,
      outcome: 'success',
    })

    return createApiResponse(rule)
  })

  app.delete('/api/v1/workflows/policy/rules/:ruleId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!await requireSuperAdmin(actorContext, reply)) return reply

    const { ruleId } = routeParams(request.params, 'ruleId')
    if (!await mayManageTeamRule(actorContext, reply, { id: ruleId })) return reply
    try {
      await deletePolicyRule(prisma, ruleId, actorContext.tenant.organizationId)
    } catch (error) {
      if (sendPolicyRuleError(reply, error)) return reply
      throw error
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'policy.deleted',
      resourceType: 'policy',
      resourceId: ruleId,
      outcome: 'success',
    })

    return reply.code(204).send()
  })

  app.post('/api/v1/workflows/policy/rules/:ruleId/bindings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!await requireSuperAdmin(actorContext, reply)) return reply

    const { ruleId } = routeParams(request.params, 'ruleId')
    const body = parseInput(AddPolicyBindingBodySchema, request.body, reply)
    if (!body) return reply
    if (!await mayManageTeamRule(actorContext, reply, { id: ruleId })) return reply

    const binding = await addPolicyBinding(
      prisma,
      ruleId,
      actorContext.tenant.organizationId,
      body.actorType,
      body.actorId,
    )
    if (!binding) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Policy rule not found')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'policy.updated',
      resourceType: 'policy',
      resourceId: ruleId,
      outcome: 'success',
      metadata: { op: 'binding.added', bindingId: binding.id, actorType: body.actorType, actorId: body.actorId },
    })

    return reply.code(201).send(createApiResponse(binding))
  })

  app.delete('/api/v1/workflows/policy/rules/:ruleId/bindings/:bindingId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!await requireSuperAdmin(actorContext, reply)) return reply

    const { ruleId, bindingId } = routeParams(request.params, 'ruleId', 'bindingId')
    if (!await mayManageTeamRule(actorContext, reply, { bindingId })) return reply
    let removed: boolean
    try {
      removed = await removePolicyBinding(prisma, bindingId, actorContext.tenant.organizationId)
    } catch (error) {
      if (sendPolicyRuleError(reply, error)) return reply
      throw error
    }
    if (!removed) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Policy binding not found')
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'policy.updated',
      resourceType: 'policy',
      resourceId: ruleId,
      outcome: 'success',
      metadata: { op: 'binding.removed', bindingId },
    })

    return reply.code(204).send()
  })
}
