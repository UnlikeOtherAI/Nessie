import { z } from 'zod'
import type { PrismaClient } from '@prisma/client'
import type { AgentEditActor } from '@nessie/runtime'
import { PolicyRunReceipt, type PolicyExperimentConfiguration } from './context-policy-contract.js'
import { readPolicyRunEvidence } from './context-policy-evidence.js'

export const PolicyUsageScope = z.object({
  receipts: z.array(z.object({ run: PolicyRunReceipt, ledgerHash: z.string().min(1) }).strict()).max(128),
  allTokens: z.number().nonnegative().finite(), allCost: z.number().nonnegative().finite(),
}).strict()
export type PolicyUsage = z.infer<typeof PolicyUsageScope>

export const readRootPolicyUsage = async (prisma: PrismaClient, actor: AgentEditActor,
  rootRunId: string, config: PolicyExperimentConfiguration): Promise<PolicyUsage> => {
  const runs = await prisma.run.findMany({ where: { OR: [{ id: rootRunId },
    { goalBudgetRootRunId: rootRunId }, { delegationRootRunId: rootRunId }] }, select: { id: true } })
  const rows = await prisma.tokenLedgerEvent.findMany({ where: { runId: { in: runs.map(run => run.id) },
    organizationId: actor.organizationId, teamId: actor.teamId!, inferenceInvocationId: { not: null } },
  select: { runId: true, inferenceInvocationId: true } })
  const scope: PolicyUsage = { receipts: [], allTokens: 0, allCost: 0 }
  for (const run of runs) {
    const ids = rows.filter(row => row.runId === run.id).map(row => z.string().min(1).parse(row.inferenceInvocationId))
    if (!ids.length) continue
    const receipt = { runId: run.id, inferenceInvocationIds: ids }
    const evidence = await readPolicyRunEvidence(prisma, actor, rootRunId, receipt, config)
    scope.allTokens += evidence.totalInputTokens + evidence.outputTokens
    scope.allCost += evidence.costCents ?? 0
    scope.receipts.push({ run: receipt, ledgerHash: evidence.ledgerHash })
  }
  return PolicyUsageScope.parse(scope)
}

/** The development scope is frozen before any heldout dispatch, but its authority and bytes stay live. */
export const verifyPolicyUsageScope = async (prisma: PrismaClient, actor: AgentEditActor,
  rootRunId: string, config: PolicyExperimentConfiguration, value: unknown): Promise<PolicyUsage> => {
  const expected = PolicyUsageScope.parse(value)
  let allTokens = 0; let allCost = 0
  for (const receipt of expected.receipts) {
    const evidence = await readPolicyRunEvidence(prisma, actor, rootRunId, receipt.run, config)
    if (evidence.ledgerHash !== receipt.ledgerHash) throw new Error('Development-time spending receipt changed')
    allTokens += evidence.totalInputTokens + evidence.outputTokens
    allCost += evidence.costCents ?? 0
  }
  if (allTokens !== expected.allTokens || allCost !== expected.allCost) throw new Error('Development spending totals changed')
  return { ...expected, allTokens, allCost }
}
