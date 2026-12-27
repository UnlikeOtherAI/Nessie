import { hashJsonValue } from '@deep/agent'
import type { PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { canUserReadRunDerivedRecord, type AgentEditActor } from '@nessie/runtime'
import { z } from 'zod'
import { PolicyUtilityPurpose, type PolicyExperimentConfiguration, type PolicyRunResult } from './context-policy-contract.js'

const Wire = z.object({ version: z.literal(1), payloadHash: z.string().regex(/^[a-f0-9]{64}$/),
  payloadBytes: z.number().int().positive(), model: z.string().min(1), reasoningEffort: z.string().min(1),
  protocol: z.enum(['openai_chat','messages','responses']), requestId: z.string().min(1),
  messageOrderHash: z.string().regex(/^[a-f0-9]{64}$/), toolSchemaHash: z.string().regex(/^[a-f0-9]{64}$/),
  systemHash: z.string().regex(/^[a-f0-9]{64}$/), cacheHintsHash: z.string().regex(/^[a-f0-9]{64}$/),
}).passthrough()
const Invocation = z.object({ invocationId: z.string().min(1), latencyMs: z.number().nonnegative().finite() })
const Metadata = z.union([
  Invocation.extend({ providerWire: Wire,
    utilityPurpose: PolicyUtilityPurpose.exclude(['decision']).optional() }).passthrough(),
  Invocation.extend({ utilityPurpose: z.literal('decision'), wireProtocol: z.enum(['jev_evaluate', 'jev_systemone']),
    providerInputBodyHash: z.string().regex(/^[a-f0-9]{64}$/), providerInputBodyBytes: z.number().int().positive(),
    providerInputModel: z.string().min(1), providerInputReasoningEffort: z.literal('none'),
    providerRequestId: z.string().min(1) }).passthrough(),
])
const count = (value: number | null): number => z.number().int().nonnegative().parse(value)

export const requirePolicyRunReadable = async (prisma: PrismaClient, actor: AgentEditActor, runId: string) => {
  const run = await prisma.run.findFirstOrThrow({ where: { id: runId,
    thread: { channel: { organizationId: actor.organizationId,
      AND: [channelInTeamWhere(actor.teamId!, actor.userId)] } } } })
  if (!await canUserReadRunDerivedRecord(prisma, { organizationId: actor.organizationId, runId,
    uoaIdentity: actor.uoaIdentity, userId: actor.userId })) throw new Error('Context policy source access revoked')
  return run
}

/** Reconstruct actual transported usage from durable billing authority, never a model's report. */
export const readPolicyRunEvidence = async (prisma: PrismaClient, actor: AgentEditActor,
  rootRunId: string, receipt: PolicyRunResult, config: PolicyExperimentConfiguration,
  policyRevision?: string) => {
  const run = await requirePolicyRunReadable(prisma, actor, receipt.runId)
  if (run.id !== rootRunId && run.goalBudgetRootRunId !== rootRunId && run.delegationRootRunId !== rootRunId) {
    throw new Error('Policy trial is outside its admitted budget root')
  }
  if (policyRevision && run.status !== 'completed') throw new Error('Trial has not completed its durable product outcome')
  if (policyRevision && (run.contextStrategy !== 'agent_managed' || run.contextPolicyRevision !== policyRevision)) {
    throw new Error('Policy trial did not use the exact admitted revision')
  }
  if (new Set(receipt.inferenceInvocationIds).size !== receipt.inferenceInvocationIds.length) {
    throw new Error('Repeated policy invocation receipt')
  }
  const rows = await prisma.tokenLedgerEvent.findMany({ where: { runId: run.id,
    organizationId: actor.organizationId, teamId: actor.teamId!,
    inferenceInvocationId: { in: receipt.inferenceInvocationIds } }, orderBy: { id: 'asc' } })
  if (rows.length !== receipt.inferenceInvocationIds.length) throw new Error('Actual policy usage is not durable yet')
  // Failed retries and utility calls are part of the bill. A runner cannot select only successful invocations.
  const all = await prisma.tokenLedgerEvent.findMany({ where: { runId: run.id, organizationId: actor.organizationId,
    teamId: actor.teamId!, inferenceInvocationId: { not: null } }, select: { inferenceInvocationId: true } })
  if (all.some(row => !row.inferenceInvocationId
    || !receipt.inferenceInvocationIds.includes(row.inferenceInvocationId))) {
    throw new Error('Policy receipt omitted physical inference usage')
  }
  let totalInputTokens = 0; let outputTokens = 0; let cacheReadTokens = 0; let cacheWriteTokens = 0
  let latencyMs = 0; let costCents = 0
  for (const row of rows) {
    const metadata = Metadata.parse(row.metadata)
    if (metadata.invocationId !== row.inferenceInvocationId) throw new Error('Wire receipt belongs to another request')
    // Purpose is server-assigned before the ledger write; main calls cannot opt into a cheap auxiliary route.
    if (metadata.utilityPurpose === 'decision' && !config.auxiliaryRoutes?.decision) {
      throw new Error('Decision inference has no frozen native auxiliary route')
    }
    const route = metadata.utilityPurpose
      ? config.auxiliaryRoutes?.[metadata.utilityPurpose] ?? config.route : config.route
    const wire = metadata.utilityPurpose === 'decision'
      ? { model: metadata.providerInputModel, protocol: metadata.wireProtocol,
        reasoningEffort: metadata.providerInputReasoningEffort } : metadata.providerWire
    if (row.provider !== route.provider || row.model !== route.model
      || wire.model !== route.model || wire.protocol !== route.protocol
      || wire.reasoningEffort !== route.reasoningEffort) {
      throw new Error('Policy trial changed the frozen actual provider/model/reasoning/transport route')
    }
    const read = count(row.cacheReadTokens ?? 0); const write = count(row.cacheWriteTokens ?? 0)
    totalInputTokens += count(row.inputTokens) + read + write
    outputTokens += count(row.outputTokens); cacheReadTokens += read; cacheWriteTokens += write
    latencyMs += metadata.latencyMs
    const amount = config.billingBasis === 'provider_charge' ? row.providerCostAmount : row.estimatedCostAmount
    const currency = config.billingBasis === 'provider_charge' ? row.providerCostCurrency : row.estimatedCostCurrency
    if (config.measurementMode === 'priced') {
      if (amount === null || currency !== config.currency) throw new Error('Comparable full policy bill is unavailable')
      const cents = Number(amount) * 100
      if (!Number.isFinite(cents) || cents < 0) throw new Error('Invalid actual policy bill')
      costCents += cents
    } else if (row.providerCostAmount !== null || row.estimatedCostAmount !== null) throw new Error('Priced route cannot use a token-only gate')
  }
  return { totalInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, latencyMs,
    costCents: config.measurementMode === 'priced' ? costCents : null, actualWire: true,
    ledgerHash: hashJsonValue(rows), ledgerEventIds: rows.map(row => row.id) }
}
