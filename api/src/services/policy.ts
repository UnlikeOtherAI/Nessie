import type { PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  PolicyAction,
  PolicyDecision,
  PolicyResourceType,
} from '@nessie/schemas'
import { PAYROLL_PEOPLE_ACTIONS, PAYROLL_RUN_ACTIONS } from '@nessie/schemas/finance-payroll-records'
import { FINANCE_CASH_POLICY_ACTIONS } from '@nessie/schemas/finance-cash'
import { FINANCE_CASH_RECOVERY_RESOURCE as recovery } from '@nessie/schemas/finance-cash-recovery'
import {
  buildScopeChain,
  checkPolicy as checkSharedPolicy,
  loadRulesForChecks,
  resolveDecision,
  type PolicyRuleRow,
} from '@nessie/team-admin'
import { isPayrollResource, supportedPayrollConditions } from './finance-payroll/policy.js'
import { financePolicyActor } from './finance-authority.js'
import type { FinanceNativeRequirement } from './finance-native-access.js'

// One evaluator owns deny/condition/approval semantics. This module discovers
// decisions; it never replaces current native human/delegated access admission.
export const checkPolicy: typeof checkSharedPolicy = (db, actor, resourceType, action, ...options) =>
  teamOnly(resourceType) ? checkTeamFinancePolicy(db, actor, resourceType, action)
    : checkSharedPolicy(db, actor, resourceType, action, ...options)

const NATIVE_ACTIONS = {
  finance_issuer: ['view', 'admin'],
  finance_invoice: ['view', 'create', 'assign', 'edit'],
  finance_credit: ['view', 'create'],
  finance_settlement: ['view', 'create', 'link', 'revoke'],
  finance_forecast: ['view', 'create'],
  finance_cash: FINANCE_CASH_POLICY_ACTIONS,
  finance_payroll_setup: ['view', 'admin', 'bind'],
  finance_payroll_people: PAYROLL_PEOPLE_ACTIONS, finance_payroll_run: PAYROLL_RUN_ACTIONS,
} as const satisfies {
  // Draft policy discovery uses the ordinary chain, including its edit and revoke decisions.
  [R in Exclude<FinanceNativeRequirement['resourceType'], 'finance_draft' | 'finance_books'>]:
    readonly Extract<FinanceNativeRequirement, { resourceType: R }>['action'][]
}
const FINANCE_ACTIONS = { ...NATIVE_ACTIONS, [recovery]: ['view'] as const }
type NativeResource = keyof typeof FINANCE_ACTIONS
const isNativeResource = (resource: PolicyResourceType): resource is NativeResource =>
  Object.hasOwn(FINANCE_ACTIONS, resource)
type PolicyCheck = { resourceType: PolicyResourceType; action: PolicyAction }
const validNativeAction = (check: PolicyCheck) => !isNativeResource(check.resourceType)
  || (FINANCE_ACTIONS[check.resourceType] as readonly PolicyAction[]).includes(check.action)

const selectedTeamRules = (rows: PolicyRuleRow[], teamId: string | null | undefined) =>
  rows.filter(row => row.scope === 'team' && row.scopeId === teamId)
    .flatMap(row => !isPayrollResource(row.resourceType) || supportedPayrollConditions(row.conditions) ? [row]
      : row.effect === 'deny' ? [{ ...row, conditions: null }] : [])

const teamOnly = (resource: PolicyResourceType) =>
  resource === recovery || isPayrollResource(resource)
export const checkFinanceCashRecoveryPolicy = (db: Pick<PrismaClient, '$queryRaw'>, actor: AuthorizedActionContext,
  action: PolicyAction = 'view') => checkTeamFinancePolicy(db, actor, recovery, action)

async function checkTeamFinancePolicy(
  prisma: Pick<PrismaClient, '$queryRaw'>, actor: AuthorizedActionContext, resourceType: PolicyResourceType, action: PolicyAction,
): Promise<PolicyDecision> {
  const { organizationId, teamId } = actor.tenant
  const chain = buildScopeChain(financePolicyActor(actor))
  if (!teamId || !validNativeAction({ resourceType, action })) return resolveDecision([], chain)
  const rules = await loadRulesForChecks(prisma, organizationId, [teamId], [resourceType], [action])
  return resolveDecision(selectedTeamRules(rules.get(resourceType + '|' + action) ?? [], teamId), chain)
}

export const checkPolicyBatch = async (
  prisma: Pick<PrismaClient, '$queryRaw'>,
  actorContext: AuthorizedActionContext,
  checks: PolicyCheck[],
): Promise<PolicyDecision[]> => {
  if (checks.length === 0) return []
  const orgId = actorContext.tenant.organizationId
  const chain = buildScopeChain(actorContext)
  const nativeChain = buildScopeChain(financePolicyActor(actorContext))
  const load = (native: boolean) => {
    const selected = checks.filter(check => isNativeResource(check.resourceType) === native
      && validNativeAction(check) && (!native || actorContext.tenant.teamId))
    if (selected.length === 0) return Promise.resolve(new Map<string, PolicyRuleRow[]>())
    return loadRulesForChecks(prisma, orgId, native ? nativeChain.scopeIds : chain.scopeIds,
      [...new Set(selected.map(check => check.resourceType))], [...new Set(selected.map(check => check.action))])
  }
  const [ordinary, native] = await Promise.all([load(false), load(true)])
  return checks.map((check): PolicyDecision => {
    const nativeResource = isNativeResource(check.resourceType)
    if (nativeResource && !actorContext.tenant.teamId)
      return { allowed: false, policySource: 'none', reasonCode: 'SCOPE_NOT_AVAILABLE' }
    const rows = validNativeAction(check) ? (nativeResource ? native : ordinary)
      .get(check.resourceType + '|' + check.action) ?? [] : []
    return resolveDecision(teamOnly(check.resourceType) ? selectedTeamRules(rows, actorContext.tenant.teamId) : rows,
      nativeResource ? nativeChain : chain)
  })
}

export const getEffectivePolicy = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  resourceTypes?: PolicyResourceType[],
  actions?: PolicyAction[],
) => {
  const allResourceTypes: PolicyResourceType[] = resourceTypes ?? [
    'agent', 'channel', 'project', 'tool', 'session', 'task',
    'review', 'approval', 'admin', 'secret', 'knowledge_space',
    'knowledge_page', 'finance_draft', 'finance_books',
    ...Object.keys(FINANCE_ACTIONS) as NativeResource[],
  ]
  // Preserve existing discovery for other resources, including drafts/books.
  const ordinaryActions: PolicyAction[] = actions ?? [
    'view', 'invoke', 'create', 'edit', 'assign', 'approve',
    'review', 'search', 'admin', 'bind', 'revoke',
  ]
  const checks: PolicyCheck[] = allResourceTypes.flatMap(resourceType => {
    const available: readonly PolicyAction[] = isNativeResource(resourceType)
      ? FINANCE_ACTIONS[resourceType].filter(action => !actions || actions.includes(action)) : ordinaryActions
    return available.map(action => ({ resourceType, action }))
  })
  const decisions = await checkPolicyBatch(prisma, actorContext, checks)
  return { decisions: checks.map((check, index) => ({ ...check, decision: decisions[index]! })) }
}
