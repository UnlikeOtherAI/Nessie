import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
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

const nativeScopeId = async (
  prisma: BudgetPrisma,
  actor: AuthorizedActionContext,
  input: BudgetInput,
  subject: { organizationId: string; teamId: string },
): Promise<string> => {
  if (input.scope_type === 'organization') return subject.organizationId
  if (input.scope_type === 'team') return subject.teamId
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
    if (project) return project.id
  } else {
    const origin = await prisma.runBillingOrigin.findUnique({
      where: { runId: input.scope_id },
    })
    if (origin?.organizationId === actor.tenant.organizationId
      && origin.teamId === teamId
      && origin.uoaOrgId === subject.organizationId
      && origin.uoaTeamId === subject.teamId) return origin.budgetRunId
  }
  throw new UoaBillingError('UOA_BILLING_CONTEXT_MISMATCH',
    'This budget scope is outside the selected team or lacks billing origin proof.', 403)
}

export async function putUoaCreditBudget(
  prisma: BudgetPrisma,
  actor: AuthorizedActionContext,
  input: BudgetInput,
  deps?: UoaBillingClientDeps,
): Promise<BillingCreditBudgetListV1> {
  const client = await createUoaBillingClient(prisma, actor, deps)
  const scopeId = await nativeScopeId(prisma, actor, input, client.subject)
  if (input.scope_type === 'project') {
    const project = await prisma.project.findUniqueOrThrow({
      where: { id: scopeId }, select: { createdAt: true },
    })
    await client.registerNativeScope({
      ...subjectQuery(client.subject), scope_type: 'project', scope_id: scopeId,
      created_at: project.createdAt.toISOString(), owner_sub: null,
    })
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
