import { getOrgPolicy, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { APPROVAL_ACTION_VALUES, PolicyActionSchema, PolicyResourceTypeSchema } from '@nessie/schemas'
import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { NEW_ORGANIZATION_DEFAULT_POLICIES } from './policy-defaults.js'
import type { PolicyRuleRow, PolicyScopeChain } from './policy-check.js'

const decisionSchema = z.object({ resourceType: PolicyResourceTypeSchema, action: z.string(),
  verdict: z.enum(['allow', 'deny', 'approval_required', 'no_match']),
  approvalActionType: z.enum(APPROVAL_ACTION_VALUES).optional(), reviewMode: z.literal('auto').optional(),
}).strict()
const projectionSchema = z.object({ baseline: z.boolean(), decisions: z.array(decisionSchema) }).strict()
const databaseAction = (action: string): string => action === 'export' ? 'export_action'
  : action === 'import' ? 'import_action' : action
const publicAction = (action: string): string => action === 'export_action' ? 'export'
  : action === 'import_action' ? 'import' : action

/** Roles in a comparison context cannot replace the independently fresh original source. */
export const freshPolicyScopeChain = async (
  organizationId: string, chain: PolicyScopeChain,
): Promise<PolicyScopeChain> => {
  const original = await freshTeamAuthority()
  if (organizationId !== original.scope.organizationId || !original.organizationRole
    || chain.actorId !== original.scope.principalId) {
    throw new TeamScopeError('The original organization policy source is required.')
  }
  return { ...chain, actorRoles: [original.organizationRole] }
}

/** Organization policy emits decisions only; private policy rows stay in one real Team. */
export const readApplicablePolicyRules = async (prisma: PrismaClient, organizationId: string, scopeIds: string[],
  resourceTypes: string[], actions: string[]): Promise<PolicyRuleRow[]> => {
  if (resourceTypes.length === 0 || actions.length === 0) return []
  const resources = [...new Set(resourceTypes.map((value) => PolicyResourceTypeSchema.parse(value)))]
  const requested = [...new Set(actions.map((value) => PolicyActionSchema.parse(value)))]
  const original = await freshTeamAuthority()
  if (organizationId !== original.scope.organizationId) {
    throw new TeamScopeError('The original policy Team is required.')
  }
  const projection = projectionSchema.parse(await getOrgPolicy().getEffectiveOrgPolicy(original.control,
    { purpose: 'access_decisions', resourceTypes: resources, actions: requested.map(databaseAction) }))
  const privateRows = await prisma.$queryRaw<PolicyRuleRow[]>(Prisma.sql`
    SELECT pr.id, pr.scope, pr.scope_id AS "scopeId", pr.resource_type AS "resourceType",
      pr.action, pr.effect, pr.priority, pr.conditions, pb.actor_type AS "actorType", pb.actor_id AS "actorId"
    FROM policy_rules pr JOIN policy_bindings pb ON pb.policy_rule_id=pr.id
    WHERE pr.organization_id=${organizationId}::uuid AND pr.team_id=${original.scope.teamId}::uuid
      AND pr.data_kind='TEAM_POLICY' AND pb.organization_id=pr.organization_id AND pb.team_id=pr.team_id
      AND pb.data_kind='TEAM_BINDING' AND pr.resource_type::text IN (${Prisma.join(resources)})
      AND pr.action::text IN (${Prisma.join(requested.map(databaseAction))})
      AND pr.scope_id IN (${Prisma.join([...new Set([original.scope.teamId, ...scopeIds])])})
    ORDER BY pr.priority,pr.id,pb.id
  `)
  const current = await freshTeamAuthority()
  if (current.organizationRole !== original.organizationRole) {
    throw new TeamScopeError('The original policy role changed.')
  }
  const inherited: PolicyRuleRow[] = projection.decisions.flatMap((decision) => {
    const action = PolicyActionSchema.parse(publicAction(decision.action))
    if (!resources.includes(decision.resourceType) || !requested.includes(action)) throw new TeamScopeError()
    if (decision.verdict === 'no_match') return []
    return [{ scope: 'organization', scopeId: organizationId, actorType: 'role', actorId: '*', priority: 0,
      resourceType: decision.resourceType, action, effect: decision.verdict === 'deny' ? 'deny' : 'allow',
      conditions: { ...(decision.verdict === 'approval_required' ? { requiresApproval: true } : {}),
        ...(decision.approvalActionType ? { approvalActionType: decision.approvalActionType } : {}),
        ...(decision.reviewMode ? { reviewMode: decision.reviewMode } : {}),
      },
    }]
  })
  const baseline: PolicyRuleRow[] = projection.baseline ? NEW_ORGANIZATION_DEFAULT_POLICIES.flatMap((rule) =>
    resources.includes(rule.resourceType) && requested.includes(rule.action)
      ? [{ ...rule, scope: 'organization', scopeId: organizationId, actorType: 'role', conditions: null }] : []) : []
  return [...inherited, ...baseline, ...privateRows.map((row) => ({ ...row, action: publicAction(row.action) }))]
}
