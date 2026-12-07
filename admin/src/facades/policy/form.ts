import { ApiClientError } from '@nessie/client-core'
import type { PolicyAction, PolicyResourceType } from '@nessie/schemas'
import { FINANCE_CASH_POLICY_ACTIONS } from '@nessie/schemas/finance-cash'

export const POLICY_RESOURCE_TYPES = [
  'agent', 'channel', 'project', 'tool', 'session', 'task', 'finance_draft', 'finance_books',
  'finance_issuer', 'finance_invoice', 'finance_credit', 'finance_settlement', 'finance_forecast', 'finance_cash',
  'finance_cash_recovery', 'finance_payroll_people', 'finance_payroll_run', 'finance_payroll_setup', 'admin',
] as const satisfies readonly PolicyResourceType[]
const ACTIONS: readonly PolicyAction[] = ['view', 'invoke', 'create', 'edit', 'bind', 'admin', 'approve']
const FINANCE_ACTIONS: Partial<Record<PolicyResourceType, readonly PolicyAction[]>> = {
  finance_draft: ['view', 'create', 'edit', 'revoke', 'admin'],
  finance_books: ['view', 'admin'],
  finance_issuer: ['view', 'admin'],
  finance_invoice: ['view', 'create', 'assign', 'edit'],
  finance_credit: ['view', 'create'],
  finance_settlement: ['view', 'create', 'link', 'revoke'],
  finance_forecast: ['view', 'create'],
  finance_cash: [...FINANCE_CASH_POLICY_ACTIONS, 'bind'],
  finance_cash_recovery: ['view'],
  finance_payroll_people: ['view', 'create', 'edit'],
  finance_payroll_run: ['view', 'create', 'edit', 'approve', 'export'],
  finance_payroll_setup: ['view', 'admin', 'bind'],
}
export const policyActionsFor = (resource: PolicyResourceType): readonly PolicyAction[] =>
  FINANCE_ACTIONS[resource] ?? ACTIONS
export const isTeamFinanceRule = (resource: PolicyResourceType): boolean => Object.hasOwn(FINANCE_ACTIONS, resource)
export const isNativeFinanceRule = (resource: PolicyResourceType): boolean => isTeamFinanceRule(resource)
  && resource !== 'finance_draft' && resource !== 'finance_books'
export const POLICY_FORM_ACTIONS = [
  ...new Set(POLICY_RESOURCE_TYPES.flatMap(resource => [...policyActionsFor(resource)])),
]

export type CreateRuleInput = { resourceType: PolicyResourceType; action: PolicyAction; effect: 'allow' | 'deny';
  bindings: Array<{ actorType: string; actorId: string }> }
/** Scope comes from the current selected team, never an input spread or an ambient project. */
export const policyRuleBody = (input: CreateRuleInput, context: { organizationId: string; teamId?: string | null }) => {
  const teamFinanceRule = isTeamFinanceRule(input.resourceType)
  if (teamFinanceRule && !context.teamId) throw new ApiClientError('Access denied', 'FORBIDDEN', 403)
  if (teamFinanceRule && !policyActionsFor(input.resourceType).includes(input.action))
    throw new ApiClientError('Invalid policy action', 'VALIDATION_ERROR', 400)
  return { resourceType: input.resourceType, action: input.action, effect: input.effect, bindings: input.bindings,
    scope: teamFinanceRule ? 'team' : 'organization', scopeId: teamFinanceRule ? context.teamId! : context.organizationId,
    priority: 100 }
}
