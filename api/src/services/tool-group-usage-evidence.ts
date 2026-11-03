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
  invocationComplete: boolean; dispatchComplete: boolean
  correctionChainComplete: boolean; receipts: ToolGroupLedgerReceipt[]
  noProviderDispatch?: boolean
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
  physicalAttempts: Array<{ dispatchId: string | null; receiptId: string | null; reason: string }>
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
 * Resolves authoritative receipt settlement. Token counts alone, a pending dispatch or
 * matching outer request cohort cannot settle a particular inference invocation.
 */
export const classifyToolGroupUsageEvidence = (target: ToolGroupUsageTarget,
  evidence: ToolGroupLedgerEvidence | null): ToolGroupUsageProof => {
  const proof: ToolGroupUsageProof = {
    contract: 'nessie-evaluation-usage-evidence-v1', invocationId: target.invocationId,
    usageEventId: target.usageEventId, requestId: target.requestId, service: target.service, model: target.model,
    resolution: 'unknown', correlation: 'unmatched', reason: 'LEDGER_RECEIPT_UNAVAILABLE',
    dispatchId: null, receiptId: null, receiptChain: [], usage: null, providerCost: null, physicalAttempts: [],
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
  if (evidence.dispatchStatus !== 'metered' && !evidence.noProviderDispatch) {
    return { ...proof, reason: 'LEDGER_DISPATCH_UNSETTLED' }
  }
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
  if (evidence.invocationComplete !== true || evidence.dispatchComplete !== true) {
    return { ...proof, reason: evidence.invocationComplete !== true
      ? 'LEDGER_INVOCATION_SET_INCOMPLETE' : 'LEDGER_DISPATCH_INCOMPLETE' }
  }
  if (evidence.noProviderDispatch && evidence.dispatchStatus === 'not_dispatched'
    && receipt.billingStatus === 'nonbillable' && receipt.costProvenance === 'provider_not_dispatched'
    && receipt.rawActualCost === null
    && receipt.inputTokens === 0 && receipt.cachedInputTokens === 0 && receipt.outputTokens === 0) {
    return { ...proof, resolution: 'settled', reason: 'LEDGER_PROVIDER_NOT_DISPATCHED',
      usage: { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 },
      providerCost: typeof receipt.currency === 'string' && /^[A-Z]{3}$/.test(receipt.currency)
        ? { amount: '0.000000000000000000', currency: receipt.currency } : null }
  }
  if (receipt.billingStatus !== 'metered' || receipt.costProvenance !== 'provider_actual'
    || !count(receipt.inputTokens) || !count(receipt.cachedInputTokens) || !count(receipt.outputTokens)) {
    return { ...proof, reason: 'LEDGER_USAGE_UNSETTLED' }
  }
  const providerCost = exactCost(receipt)
  if (!providerCost) return { ...proof, reason: 'LEDGER_ACTUAL_COST_UNSETTLED' }
  return { ...proof, resolution: 'settled', reason: 'LEDGER_TERMINAL_USAGE_RECEIPT',
    usage: { inputTokens: receipt.inputTokens, cacheReadTokens: receipt.cachedInputTokens,
      outputTokens: receipt.outputTokens }, providerCost }
}

/** Every physical attempt belongs to the invocation; a final successful key cannot hide an earlier liability. */
export const classifyToolGroupUsageEvidenceSet = (target: ToolGroupUsageTarget,
  evidence: ToolGroupLedgerEvidence[] | null): ToolGroupUsageProof => {
  if (!evidence?.length) return classifyToolGroupUsageEvidence(target, null)
  const proofs = evidence.map(item => classifyToolGroupUsageEvidence(target, item))
  const physicalAttempts = proofs.map(item => ({ dispatchId: item.dispatchId,
    receiptId: item.receiptId, reason: item.reason }))
  const base = { ...proofs[0]!, physicalAttempts }
  const receiptIds = proofs.flatMap(item => item.receiptChain)
  if (evidence.length > 32 || new Set(evidence.map(item => item.dispatchId)).size !== evidence.length
    || new Set(receiptIds).size !== receiptIds.length
    || proofs.some(item => item.resolution !== 'settled' || !item.usage)) {
    return { ...base, resolution: 'unknown', reason: 'LEDGER_PHYSICAL_ATTEMPT_UNSETTLED', usage: null, providerCost: null }
  }
  const usage = { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0 }
  for (const proof of proofs) for (const field of ['inputTokens', 'cacheReadTokens', 'outputTokens'] as const) {
    usage[field] += proof.usage![field]
    if (!Number.isSafeInteger(usage[field])) {
      return { ...base, resolution: 'unknown', reason: 'LEDGER_USAGE_OVERFLOW', usage: null, providerCost: null }
    }
  }
  let providerCost: ToolGroupUsageProof['providerCost'] = null
  if (proofs.every(item => item.providerCost && item.providerCost.currency === proofs[0]!.providerCost?.currency)) {
    const units = proofs.reduce((sum, item) => {
      const [whole, fraction = ''] = item.providerCost!.amount.split('.')
      return sum + BigInt(whole!) * 10n ** 18n + BigInt(fraction.padEnd(18, '0'))
    }, 0n)
    providerCost = { amount: `${units / 10n ** 18n}.${(units % 10n ** 18n).toString().padStart(18, '0')}`,
      currency: proofs[0]!.providerCost!.currency }
  }
  return { ...base, usage, providerCost, reason: 'LEDGER_COMPLETE_PHYSICAL_ATTEMPT_SET',
    receiptChain: proofs.flatMap(item => item.receiptChain) }
}

/** Observation time does not make an unchanged immutable receipt a new fact. */
export const toolGroupUsageEvidenceDigest = (target: ToolGroupUsageTarget, proof: ToolGroupUsageProof): string =>
  createHash('sha256').update(JSON.stringify({ organizationId: target.organizationId,
    teamId: target.teamId, createdByUserId: target.createdByUserId,
    legacyTrialId: target.legacyTrialId ?? null, attemptId: target.attemptId ?? null, proof })).digest('hex')
