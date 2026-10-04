import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext, UoaBillingCapability } from '@nessie/schemas'
import {
  BILLING_CREDIT_BUDGET_LIST_PATH,
  type BillingCreditBudgetListV1,
  type BillingCreditBudgetWriteV1,
} from '@unlikeotherai/billing-statement-protocol'

import {
  createUoaBillingClient,
  invalidUoaBillingResponse,
  UoaBillingError,
  type UoaBillingClientDeps,
} from './uoa-billing-client.js'
import { parseBillingCreditBudgetsV1 } from './uoa-billing-protocol.js'

type BudgetPrisma = Pick<PrismaClient, 'productAccountLink' | 'team' | 'project' | 'runBillingOrigin'>
type BudgetInput = Omit<BillingCreditBudgetWriteV1,
  'product' | 'organization_id' | 'team_id' | 'scope_id' | 'block_humans_when_over'> & {
  scope_id?: string
}

type NativeRunOrigin = {
  admittedAt: Date
  budgetRunId: string
  organizationId: string
  ownerSubject: string
  projectId: string
  runId: string
  teamId: string
  uoaOrgId: string
  uoaTeamId: string
}

const subjectQuery = (subject: { organizationId: string; teamId: string }) => ({
  product: 'nessie' as const,
  organization_id: subject.organizationId, team_id: subject.teamId,
})

export async function listUoaCreditBudgets(
  prisma: BudgetPrisma,
  actor: AuthorizedActionContext,
  deps?: UoaBillingClientDeps,
): Promise<BillingCreditBudgetListV1> {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const expected = subjectQuery(client.subject)
  const value = parseBillingCreditBudgetsV1(await client.requestJson(
    'GET', BILLING_CREDIT_BUDGET_LIST_PATH, undefined, expected))
  if (!value || Object.entries(expected).some(([key, target]) =>
    value[key as keyof typeof expected] !== target)) {
    return invalidUoaBillingResponse('credit budgets outside the selected team')
  }
  return value
}

const nativeScope = async (
  prisma: BudgetPrisma,
  actor: AuthorizedActionContext,
  input: BudgetInput,
  subject: { organizationId: string; teamId: string },
  capability: UoaBillingCapability,
): Promise<{ scopeId: string; runOrigin?: NativeRunOrigin }> => {
  if (input.scope_type === 'organization') return { scopeId: subject.organizationId }
  if (input.scope_type === 'team') return { scopeId: subject.teamId }
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!teamId || !input.scope_id) {
    throw new UoaBillingError('UOA_BILLING_CONTEXT_MISMATCH',
      'Select a team and a native budget scope.', 403)
  }
  if (input.scope_type === 'project') {
    const project = await prisma.project.findFirst({ where: {
      id: input.scope_id, organizationId: actor.tenant.organizationId,
      teamId, deletedAt: null,
    }, select: { id: true } })
    if (project) return { scopeId: project.id }
  } else {
    const origin = await prisma.runBillingOrigin.findUnique({
      where: { runId: input.scope_id },
    })
    if (origin?.organizationId === actor.tenant.organizationId
      && origin.teamId === teamId
      && origin.uoaOrgId === subject.organizationId
      && origin.uoaTeamId === subject.teamId
      && (capability.canManageBilling
        || origin.ownerSubject === capability.scope.userId)) {
      return { scopeId: origin.runId, runOrigin: origin }
    }
  }
  throw new UoaBillingError('UOA_BILLING_CONTEXT_MISMATCH',
    'This budget scope is outside the selected team or lacks billing origin proof.', 403)
}

export async function putUoaCreditBudget(
  prisma: BudgetPrisma,
  actor: AuthorizedActionContext,
  input: BudgetInput,
  capability: UoaBillingCapability,
  deps?: UoaBillingClientDeps,
): Promise<BillingCreditBudgetListV1> {
  if (!capability.canManageBilling && (input.scope_type !== 'run'
    || input.period !== 'per_run' || input.mode !== 'enforce'
    || input.limit_credits === null || input.degrade_model !== null
    || input.degrade_provider !== null)) {
    throw new UoaBillingError('UOA_BILLING_FORBIDDEN',
      'Only the run owner may set a finite enforced cap for their own run.', 403)
  }
  const client = await createUoaBillingClient(prisma, actor, deps)
  const { scopeId, runOrigin } = await nativeScope(prisma, actor, input,
    client.subject, capability)
  if (input.scope_type === 'project') {
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: scopeId }, select: { createdAt: true },
    })
    await client.registerNativeScope({
      ...subjectQuery(client.subject), scope_type: 'project', scope_id: scopeId,
      created_at: project.createdAt.toISOString(), owner_sub: null,
    })
  }
  if (runOrigin) {
    const root = runOrigin.budgetRunId === runOrigin.runId ? runOrigin
      : await prisma.runBillingOrigin.findUnique({
        where: { runId: runOrigin.budgetRunId },
      })
    if (!root || root.organizationId !== runOrigin.organizationId
      || root.teamId !== runOrigin.teamId || root.projectId !== runOrigin.projectId
      || root.uoaOrgId !== runOrigin.uoaOrgId || root.uoaTeamId !== runOrigin.uoaTeamId
      || root.budgetRunId !== root.runId) {
      throw new UoaBillingError('UOA_BILLING_CONTEXT_MISMATCH',
        'The original run billing scope lacks immutable ownership proof.', 409)
    }
    const common = { ...subjectQuery(client.subject), scope_type: 'run' as const }
    // A continuation may be admitted by a different team member. Their cap
    // applies to the physical run without changing the original root owner or
    // attempting a forbidden registration of that other person's root.
    if (root.runId === runOrigin.runId
      || root.ownerSubject === runOrigin.ownerSubject) {
      await client.registerNativeScope({ ...common, scope_id: root.runId,
        created_at: root.admittedAt.toISOString(), owner_sub: root.ownerSubject })
    }
    if (runOrigin.runId !== root.runId) {
      await client.registerNativeScope({ ...common, scope_id: runOrigin.runId,
        created_at: runOrigin.admittedAt.toISOString(), owner_sub: runOrigin.ownerSubject })
    }
  }
  await client.requestJson('PUT', BILLING_CREDIT_BUDGET_LIST_PATH, {
    ...subjectQuery(client.subject), ...input, scope_id: scopeId,
    block_humans_when_over: true,
  })
  return listUoaCreditBudgets(prisma, actor, deps)
}

export async function deleteUoaCreditBudget(
  prisma: BudgetPrisma,
  actor: AuthorizedActionContext,
  policyId: string,
  expectedVersion: number,
  deps?: UoaBillingClientDeps,
): Promise<BillingCreditBudgetListV1> {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const path = `${BILLING_CREDIT_BUDGET_LIST_PATH}/${policyId}`
  const result = await client.requestJson('DELETE', path,
    { expected_version: expectedVersion }, subjectQuery(client.subject))
  if (!result || typeof result !== 'object'
    || (result as Record<string, unknown>).status !== 'disabled'
    || (result as Record<string, unknown>).policy_id !== policyId) {
    return invalidUoaBillingResponse('an invalid credit budget deletion')
  }
  return listUoaCreditBudgets(prisma, actor, deps)
}
