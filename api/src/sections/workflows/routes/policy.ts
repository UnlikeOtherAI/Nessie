import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { emitAuditEvent } from '../../../platform/audit.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import {
  createApiResponse,
  parseRequest,
  sendApiError,
  sendCreated,
  sendNoContent,
} from '../../../platform/http.js'
import {
  AddPolicyBindingBodySchema,
  CreatePolicyRuleBodySchema,
  PolicyCheckBodySchema,
  UpdatePolicyRuleBodySchema,
} from '../contracts/policy.js'
import type { WorkflowsSectionDeps } from '../deps.js'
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

export type PolicyRoutesDeps = Pick<
  WorkflowsSectionDeps,
  'prisma' | 'requireActorContext' | 'requireOwner'
>

const RuleIdParamsSchema = z.object({ ruleId: NonEmptyStringSchema })
const RuleBindingParamsSchema = z.object({
  ruleId: NonEmptyStringSchema,
  bindingId: NonEmptyStringSchema,
})
const ListPolicyRulesQuerySchema = z.object({
  scope: z.string().optional(),
  scopeId: z.string().optional(),
  resourceType: z.string().optional(),
  cursor: z.string().optional(),
  direction: z.string().optional(),
  limit: z.string().optional(),
})

export const registerPolicyRoutes = (app: FastifyInstance, deps: PolicyRoutesDeps): void => {
  const { prisma, requireActorContext, requireOwner } = deps

  const sendPolicyRuleError = (reply: FastifyReply, error: unknown): boolean => {
    if (error instanceof PolicyRuleError) {
      sendApiError(reply, error.httpStatus, error.code, error.message)
      return true
    }
    return false
  }

  app.get('/policy/effective', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const result = await getEffectivePolicy(prisma, actorContext)
    return createApiResponse(result)
  })

  app.post('/policy/check', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const parsed = parseRequest({ body: PolicyCheckBodySchema }, request, reply)
    if (!parsed) return reply
    const { body } = parsed

    const decision = await checkPolicy(prisma, actorContext, body.resourceType, body.action)

    return createApiResponse(decision)
  })

  app.get('/policy/rules', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ query: ListPolicyRulesQuerySchema }, request, reply)
    if (!parsed) return reply
    const { query } = parsed
    type ListPolicyRulesFilters = Parameters<typeof listPolicyRules>[2]
    const result = await listPolicyRules(prisma, actorContext.tenant.organizationId, {
      scope: query.scope as ListPolicyRulesFilters extends { scope?: infer S } ? S : never,
      scopeId: query.scopeId,
      resourceType:
        query.resourceType as ListPolicyRulesFilters extends { resourceType?: infer R }
          ? R
          : never,
      cursor: query.cursor,
      direction: query.direction === 'backward' ? 'backward' : 'forward',
      limit: query.limit ? parseInt(query.limit, 10) : undefined,
    })

    return createApiResponse(result.data, result.meta)
  })

  app.post('/policy/rules', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ body: CreatePolicyRuleBodySchema }, request, reply)
    if (!parsed) return reply
    const { body } = parsed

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

    return sendCreated(reply, rule)
  })

  app.put('/policy/rules/:ruleId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest(
      { params: RuleIdParamsSchema, body: UpdatePolicyRuleBodySchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { ruleId } = parsed.params
    const { body } = parsed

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

  app.delete('/policy/rules/:ruleId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: RuleIdParamsSchema }, request, reply)
    if (!parsed) return reply
    const { ruleId } = parsed.params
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

    return sendNoContent(reply)
  })

  app.post('/policy/rules/:ruleId/bindings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest(
      { params: RuleIdParamsSchema, body: AddPolicyBindingBodySchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { ruleId } = parsed.params
    const { body } = parsed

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

    return sendCreated(reply, binding)
  })

  app.delete('/policy/rules/:ruleId/bindings/:bindingId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOwner(actorContext, reply)) return reply

    const parsed = parseRequest({ params: RuleBindingParamsSchema }, request, reply)
    if (!parsed) return reply
    const { ruleId, bindingId } = parsed.params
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

    return sendNoContent(reply)
  })
}
