import type { PrismaClient } from '@prisma/client'
import {
  RunCreditBudgetPrepareJobPayloadSchema,
  RunExecuteJobPayloadSchema,
  type RunCreditBudgetPrepareJobPayload,
} from '@nessie/schemas'
import {
  activeTeamMatchesAttribution,
  attributionFromActorContext,
  createNativeBudgetClientFromEnv,
  loadUoaProductIdentity,
  type NativeRunScope,
  type UoaProductIdentity,
} from '@nessie/runtime'

type BudgetClient = NonNullable<ReturnType<typeof createNativeBudgetClientFromEnv>>
type Origin = NonNullable<Awaited<ReturnType<PrismaClient['runBillingOrigin']['findUnique']>>>

const microcredits = (value: unknown): bigint | null => {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value)) {
    return null
  }
  const [whole, fraction = ''] = value.split('.')
  return BigInt(whole!) * 1_000_000n + BigInt(fraction.padEnd(6, '0'))
}

// The root may sit in another project: delegated work keeps one root budget.
const sameOrigin = (physical: Origin, root: Origin): boolean =>
  root.runId === root.budgetRunId
  && physical.organizationId === root.organizationId
  && physical.teamId === root.teamId
  && physical.uoaOrgId === root.uoaOrgId
  && physical.uoaTeamId === root.uoaTeamId

const assertList = (value: unknown, identity: UoaProductIdentity): Array<Record<string, unknown>> => {
  if (!value || typeof value !== 'object') throw new Error('UOA returned no credit budgets.')
  const list = value as Record<string, unknown>
  if (list.product !== 'nessie' || list.organization_id !== identity.organizationId
    || list.team_id !== identity.teamId || !Array.isArray(list.budgets)) {
    throw new Error('UOA returned credit budgets outside the run team.')
  }
  return list.budgets as Array<Record<string, unknown>>
}

const policyMatches = (
  budgets: Array<Record<string, unknown>>,
  scopeId: string,
  limitCredits: string,
): boolean => {
  const matches = budgets.filter((entry) => entry.scope_type === 'run'
    && entry.scope_id === scopeId && entry.period === 'per_run')
  if (matches.length > 1) throw new Error('UOA returned ambiguous run credit budgets.')
  const existing = matches[0]
  if (!existing) return false
  if (existing.mode !== 'enforce'
    || microcredits(existing.limit_credits) !== microcredits(limitCredits)
    || existing.block_humans_when_over !== true
    || existing.degrade_model !== null || existing.degrade_provider !== null) {
    throw new Error('The run has a conflicting credit budget; its paid work remains held.')
  }
  return true
}

/**
 * The run job is claimable only after this preparation job registers the
 * immutable origin and UOA acknowledges the exact cap. A lost ACK safely
 * repeats registration and reads the already-installed policy before release.
 */
export async function prepareRunCreditBudget(
  prisma: PrismaClient,
  rawPayload: RunCreditBudgetPrepareJobPayload,
  deps: {
    client?: BudgetClient
    loadIdentity?: typeof loadUoaProductIdentity
    teamMatches?: typeof activeTeamMatchesAttribution
  } = {},
): Promise<void> {
  const { runId, authorizerActorContext } = RunCreditBudgetPrepareJobPayloadSchema.parse(rawPayload)
  const held = await prisma.queueJob.findFirst({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: runId } },
    select: { id: true, payload: true, status: true },
  })
  if (!held) throw new Error('The admitted run budget has no execution job.')
  if (held.status !== 'budget_held') {
    if (['pending', 'processing', 'done'].includes(held.status)) return
    throw new Error('The admitted run budget has an invalid execution state.')
  }
  const runJob = RunExecuteJobPayloadSchema.parse(held.payload)
  const limitCredits = runJob.creditBudgetIntent?.limitCredits
  if (!limitCredits || runJob.runId !== runId) {
    throw new Error('The held run lacks its immutable credit-budget intent.')
  }
  const attribution = attributionFromActorContext(authorizerActorContext, {
    agentId: runJob.agentId, runId,
  })
  const identity = await (deps.loadIdentity ?? loadUoaProductIdentity)(prisma, attribution, 'nessie')
  if (!identity || !await (deps.teamMatches ?? activeTeamMatchesAttribution)(
    prisma, attribution, identity)) {
    throw new Error('The run budget authorizer has no current linked UOA team identity.')
  }
  const physical = await prisma.runBillingOrigin.findUnique({ where: { runId } })
  if (!physical || physical.organizationId !== attribution.organizationId
    || physical.teamId !== attribution.teamId
    || physical.uoaOrgId !== identity.organizationId
    || physical.uoaTeamId !== identity.teamId) {
    throw new Error('The held run lacks selected-team billing origin proof.')
  }
  const root = physical.budgetRunId === runId ? physical
    : await prisma.runBillingOrigin.findUnique({ where: { runId: physical.budgetRunId } })
  if (!root || !sameOrigin(physical, root)) {
    throw new Error('The held run lacks its original root billing proof.')
  }
  const client = deps.client ?? createNativeBudgetClientFromEnv()
  if (!client || !identity.organizationId || !identity.teamId) {
    throw new Error('Nessie credit-budget authority is not configured.')
  }
  const common = { product: 'nessie' as const,
    organization_id: identity.organizationId, team_id: identity.teamId,
    scope_type: 'run' as const }
  const scope = (origin: Origin): NativeRunScope => ({ ...common,
    scope_id: origin.runId, created_at: origin.admittedAt.toISOString(),
    owner_sub: origin.ownerSubject })
  // A continuation can have a new physical authorizer while its original
  // budget root remains owned by another team member. The new cap belongs to
  // the physical run; the root's existing ceiling is inherited by Ledger.
  // A nonmanager cannot register another person's root, even on exact replay.
  if (root.runId === physical.runId || root.ownerSubject === physical.ownerSubject) {
    await client.register(identity, scope(root))
  }
  if (physical.runId !== root.runId) await client.register(identity, scope(physical))

  const installed = policyMatches(assertList(await client.list(identity), identity),
    physical.runId, limitCredits)
  if (!installed) {
    await client.put(identity, { ...common, scope_id: physical.runId,
      period: 'per_run', mode: 'enforce', limit_credits: limitCredits,
      warn_threshold_percent: 80, block_humans_when_over: true,
      degrade_model: null, degrade_provider: null })
    if (!policyMatches(assertList(await client.list(identity), identity),
      physical.runId, limitCredits)) {
      throw new Error('UOA did not confirm the run credit budget.')
    }
  }
  const released = await prisma.queueJob.updateMany({
    where: { id: held.id, status: 'budget_held' }, data: { status: 'pending' },
  })
  if (released.count !== 1) {
    throw new Error('The admitted run budget could not release its execution job.')
  }
}
