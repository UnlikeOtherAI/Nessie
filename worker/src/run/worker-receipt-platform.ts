import { Prisma } from '@prisma/client'

/** Only the platform supplies usage and the scoped archive directory in a returned receipt. */
export const workerReceiptPlatformDetails = async (
  tx: Prisma.TransactionClient, runId: string, assignmentId?: string,
) => {
  const runs = assignmentId ? await tx.run.findMany({ where: { delegationInvocationId: assignmentId },
    select: { id: true } }) : []
  const runIds = [...new Set([runId, ...runs.map(row => row.id)])]
  const runScope = { runId: { in: runIds } }
  const usage = await tx.tokenLedgerEvent.findMany({ where: runScope,
    select: { provider: true, model: true, providerId: true, modelSubscriptionId: true,
      localInferenceBindingId: true, inferenceInvocationId: true, totalTokens: true,
      inputTokens: true, outputTokens: true,
      cacheReadTokens: true, cacheWriteTokens: true,
      providerCostAmount: true, providerCostCurrency: true, estimatedCostAmount: true,
      estimatedCostCurrency: true, billingSource: true } })
  const refs = await tx.runContextEvidence.findMany({ where: { ...runScope, contextKey: 'root' },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 16,
    select: { id: true, runId: true, contextKey: true } })
  const retainedEvidenceCount = await tx.runContextEvidence.count({ where: { ...runScope, contextKey: 'root' } })
  const groups = new Map<string, typeof usage>()
  for (const row of usage) {
    const key = JSON.stringify([row.provider, row.model, row.providerId, row.modelSubscriptionId,
      row.localInferenceBindingId, row.billingSource, row.providerCostCurrency, row.estimatedCostCurrency])
    groups.set(key, [...(groups.get(key) ?? []), row])
  }
  const summaries = [...groups.values()].map(rows => {
    const first = rows[0]!
    const sum = (field: 'inputTokens' | 'outputTokens' | 'totalTokens' | 'cacheReadTokens' | 'cacheWriteTokens'
    ) => rows.every(row => row[field] !== null)
      ? rows.reduce((total, row) => total + Number(row[field]), 0) : null
    const cost = (field: 'providerCostAmount' | 'estimatedCostAmount') => rows.every(row => row[field] !== null)
      ? rows.reduce((total, row) => total.add(row[field]!), new Prisma.Decimal(0)).toString() : null
    return { provider: first.provider, model: first.model, providerId: first.providerId,
      modelSubscriptionId: first.modelSubscriptionId, localInferenceBindingId: first.localInferenceBindingId,
      billingSource: first.billingSource, invocationCount: rows.length,
      inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), totalTokens: sum('totalTokens'),
      cacheReadTokens: sum('cacheReadTokens'), cacheWriteTokens: sum('cacheWriteTokens'),
      providerCostAmount: cost('providerCostAmount'), providerCostCurrency: first.providerCostCurrency,
      estimatedCostAmount: cost('estimatedCostAmount'), estimatedCostCurrency: first.estimatedCostCurrency }
  })
  return { usage: JSON.parse(JSON.stringify(summaries)) as Prisma.InputJsonValue,
    retainedEvidence: refs.map(row => ({ evidenceId: row.id, runId: row.runId, contextKey: row.contextKey })),
    retainedEvidenceCount }
}
