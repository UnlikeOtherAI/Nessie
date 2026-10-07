import type { Prisma } from '@prisma/client'

/** Only the platform supplies usage and the scoped archive directory in a returned receipt. */
export const workerReceiptPlatformDetails = async (tx: Prisma.TransactionClient, runId: string) => {
  const usage = await tx.tokenLedgerEvent.findMany({ where: { runId },
    select: { inferenceInvocationId: true, totalTokens: true, inputTokens: true, outputTokens: true,
      cacheReadTokens: true, cacheWriteTokens: true,
      providerCostAmount: true, providerCostCurrency: true, estimatedCostAmount: true,
      estimatedCostCurrency: true, billingSource: true } })
  const refs = await tx.runContextEvidence.findMany({ where: { runId, contextKey: 'root' },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 16,
    select: { id: true, contextKey: true } })
  const retainedEvidenceCount = await tx.runContextEvidence.count({ where: { runId, contextKey: 'root' } })
  return { usage: JSON.parse(JSON.stringify(usage)) as Prisma.InputJsonValue,
    retainedEvidence: refs.map(row => ({ evidenceId: row.id, runId, contextKey: row.contextKey })),
    retainedEvidenceCount }
}
