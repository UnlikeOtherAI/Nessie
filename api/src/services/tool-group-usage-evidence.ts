import { createHash } from 'node:crypto'

export type ToolGroupUsageReference = { legacyTrialId: string; attemptId?: never }
  | { attemptId: string; legacyTrialId?: never }
export type ToolGroupUsageTarget = ToolGroupUsageReference & {
  organizationId: string; teamId: string; createdByUserId: string
  invocationId: string; usageEventId: string; requestId: string; outerRequestId: string
  service: string; model: string
}
export type ToolGroupLedgerReceipt = {
  id: string; supersedesReceiptId: string | null; service: string; model: string
  billingStatus: string; costProvenance: string
  inputTokens: number | null; cachedInputTokens: number | null; outputTokens: number | null
  rawActualCost: string | null; currency: string | null
}

/** Safe fields from a configured server-side Ledger reader, never an HTTP request body. */
export type ToolGroupLedgerEvidence = {
  organizationId: string; teamId: string; createdByUserId: string
  requestId: string; dispatchId: string; service: string; model: string
  dispatchStatus: string; originalReceiptId: string | null
  correctionChainComplete: boolean; receipts: ToolGroupLedgerReceipt[]
}
export type ToolGroupUsageProof = {
  contract: 'nessie-evaluation-usage-evidence-v1'
  invocationId: string; usageEventId: string; requestId: string; service: string; model: string
  resolution: 'unknown' | 'settled'
  correlation: 'unmatched' | 'request_cohort' | 'exact_request'
  reason: string; dispatchId: string | null; receiptId: string | null
  receiptChain: string[]
  usage: { inputTokens: number; cacheReadTokens: number; outputTokens: number } | null
  providerCost: { amount: string; currency: string } | null
}

const safeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value)
const count = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const exactCost = (receipt: ToolGroupLedgerReceipt): ToolGroupUsageProof['providerCost'] =>
  typeof receipt.rawActualCost === 'string' && /^(?:0|[1-9][0-9]{0,37})(?:\.[0-9]{1,18})?$/.test(receipt.rawActualCost)
    && typeof receipt.currency === 'string' && /^[A-Z]{3}$/.test(receipt.currency)
    ? { amount: receipt.rawActualCost, currency: receipt.currency } : null

/**
 * Resolves operational usage only. A local event, estimate, pending dispatch or
 * matching outer request cohort cannot settle a particular inference invocation.
 */
export const classifyToolGroupUsageEvidence = (target: ToolGroupUsageTarget,
  evidence: ToolGroupLedgerEvidence | null): ToolGroupUsageProof => {
  const proof: ToolGroupUsageProof = {
    contract: 'nessie-evaluation-usage-evidence-v1', invocationId: target.invocationId,
    usageEventId: target.usageEventId, requestId: target.requestId, service: target.service, model: target.model,
    resolution: 'unknown', correlation: 'unmatched', reason: 'LEDGER_RECEIPT_UNAVAILABLE',
    dispatchId: null, receiptId: null, receiptChain: [], usage: null, providerCost: null,
  }
  if (!evidence) return proof
  if (evidence.organizationId !== target.organizationId || evidence.teamId !== target.teamId
    || evidence.createdByUserId !== target.createdByUserId) {
    return { ...proof, reason: 'LEDGER_RECEIPT_SCOPE_MISMATCH' }
  }
  proof.dispatchId = safeId(evidence.dispatchId) ? evidence.dispatchId : null
  proof.correlation = evidence.requestId === target.requestId ? 'exact_request'
    : evidence.requestId === target.outerRequestId ? 'request_cohort' : 'unmatched'
  if (proof.correlation !== 'exact_request') {
    return { ...proof, reason: 'LEDGER_INVOCATION_CORRELATION_UNPROVEN' }
  }
  if (!proof.dispatchId || evidence.service !== target.service || evidence.model !== target.model) {
    return { ...proof, reason: 'LEDGER_DISPATCH_MISMATCH' }
  }
  if (evidence.dispatchStatus !== 'metered') return { ...proof, reason: 'LEDGER_DISPATCH_UNSETTLED' }
  if (!safeId(evidence.originalReceiptId) || !evidence.correctionChainComplete
    || evidence.receipts.length === 0 || evidence.receipts.length > 32) {
    return { ...proof, reason: 'LEDGER_RECEIPT_CHAIN_INCOMPLETE' }
  }
  let previous: string | null = null
  for (const receipt of evidence.receipts) {
    if (!safeId(receipt.id) || proof.receiptChain.includes(receipt.id)
      || receipt.supersedesReceiptId !== previous || receipt.service !== target.service
      || receipt.model !== target.model || (!previous && receipt.id !== evidence.originalReceiptId)) {
      return { ...proof, reason: 'LEDGER_RECEIPT_CHAIN_INVALID', receiptChain: [] }
    }
    proof.receiptChain.push(receipt.id)
    previous = receipt.id
  }
  const receipt = evidence.receipts[evidence.receipts.length - 1]!
  proof.receiptId = receipt.id
  if (receipt.billingStatus !== 'metered' || receipt.costProvenance !== 'provider_actual'
    || !count(receipt.inputTokens) || !count(receipt.cachedInputTokens) || !count(receipt.outputTokens)) {
    return { ...proof, reason: 'LEDGER_USAGE_UNSETTLED' }
  }
  return { ...proof, resolution: 'settled', reason: 'LEDGER_TERMINAL_USAGE_RECEIPT',
    usage: { inputTokens: receipt.inputTokens, cacheReadTokens: receipt.cachedInputTokens,
      outputTokens: receipt.outputTokens }, providerCost: exactCost(receipt) }
}

/** Observation time does not make an unchanged immutable receipt a new fact. */
export const toolGroupUsageEvidenceDigest = (target: ToolGroupUsageTarget, proof: ToolGroupUsageProof): string =>
  createHash('sha256').update(JSON.stringify({ organizationId: target.organizationId,
    teamId: target.teamId, createdByUserId: target.createdByUserId,
    legacyTrialId: target.legacyTrialId ?? null, attemptId: target.attemptId ?? null, proof })).digest('hex')
