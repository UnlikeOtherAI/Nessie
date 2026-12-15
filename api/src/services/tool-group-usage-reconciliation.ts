import type { AuthorizedActionContext } from '@nessie/schemas'
import { requireToolGroupEvaluationAuthority, ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'
import type { ToolGroupEvaluationDeps } from './tool-group-evaluation.js'
import { classifyToolGroupUsageEvidenceSet, type ToolGroupLedgerEvidence,
  type ToolGroupUsageReference, type ToolGroupUsageTarget } from './tool-group-usage-evidence.js'
import { appendToolGroupUsageEvidence, readToolGroupUsageTarget,
  TOOL_GROUP_USAGE_EVIDENCE_SOURCE } from './tool-group-usage-evidence-store.js'
import { createToolGroupLedgerReceiptReader } from './tool-group-ledger-receipt-reader.js'

/** Configured by the server operator. No route accepts a receipt or this reader from a client. */
export type ToolGroupUsageEvidenceReader = {
  source: typeof TOOL_GROUP_USAGE_EVIDENCE_SOURCE
  read: (target: Readonly<ToolGroupUsageTarget>) => Promise<{
    evidence: ToolGroupLedgerEvidence[] | null; observedAt: Date
  }>
}
type Deps = Pick<ToolGroupEvaluationDeps, 'prisma' | 'config' | 'ledgerIdentity' | 'authorize'> & {
  usageEvidenceReader?: ToolGroupUsageEvidenceReader
}

/** Append evidence only; the original claim, local usage row and evaluation result are never changed. */
export const reconcileToolGroupUsageEvidence = async (deps: Deps, actor: AuthorizedActionContext,
  reference: ToolGroupUsageReference, invocationId: string) => {
  const admitted = await requireToolGroupEvaluationAuthority({ ...deps, actor, baseUrl: deps.config.baseUrl })
  const reader = deps.usageEvidenceReader ?? createToolGroupLedgerReceiptReader({ ...deps, actor })
  if (!reader || reader.source !== TOOL_GROUP_USAGE_EVIDENCE_SOURCE) {
    throw new ToolGroupEvaluationError('EVALUATION_RECEIPT_READER_UNAVAILABLE',
      'An authoritative operational receipt reader is unavailable.', 503)
  }
  const target = await readToolGroupUsageTarget(deps.prisma, admitted.scope, reference, invocationId)
  const observed = await reader.read(Object.freeze(target))
  const proof = classifyToolGroupUsageEvidenceSet(target, observed.evidence)
  return appendToolGroupUsageEvidence(deps.prisma, { target, proof, source: reader.source,
    observedAt: observed.observedAt, auditRequestId: actor.actionContext.requestId })
}
