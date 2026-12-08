import { PolicyConditionsSchema, type PolicyAction, type PolicyResourceType } from '@nessie/schemas'
import { PAYROLL_PEOPLE_ACTIONS, PAYROLL_RUN_ACTIONS } from '@nessie/schemas/finance-payroll-records'

export const payrollResources = ['finance_payroll_people', 'finance_payroll_run', 'finance_payroll_setup'] as const
export const isPayrollResource = (resource: string) =>
  resource === 'finance_payroll_people' || resource === 'finance_payroll_run' || resource === 'finance_payroll_setup'
const supported = PolicyConditionsSchema.pick({ timeWindow: true, requiresApproval: true,
  approvalActionType: true }).strict()
export const supportedPayrollConditions = (value: unknown) => value == null || supported.safeParse(value).success
export const payrollRuleAction = (resource: PolicyResourceType, action: PolicyAction) =>
  ((resource === 'finance_payroll_setup' ? ['view', 'admin', 'bind'] : resource === 'finance_payroll_people' ?
    PAYROLL_PEOPLE_ACTIONS : PAYROLL_RUN_ACTIONS) as readonly string[]).includes(action)
