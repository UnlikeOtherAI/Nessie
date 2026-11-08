import type { FinanceNativeLegalStatement, FinanceNativeLegalTarget, FinanceNativeLegalSource } from '@nessie/schemas/finance-native-legal'
import { financeNativeHash } from '../finance-native-core/commitment.js'
import { refuseLegal as refuse } from './errors.js'

export type LegalFact = { sequence: string; id: string; operationId: string; revision: number;
  statement: FinanceNativeLegalStatement; source: FinanceNativeLegalSource; knownAt: string; effectiveAt: string }
export type LegalRetention = { minimumRetainThrough: string; legalHold: boolean;
  unresolvedClaims: string[]; deletionEligibility: 'not_assessed' }
/** A later known record never rewrites a failed/unknown attempt or an earlier recipient-effort date. */
export function validateLegalAttempt(previous: readonly LegalFact[], statement: FinanceNativeLegalStatement,
  expectedRevision: number): number {
  if (statement.kind !== 'availability') return 1
  const attempts = previous.filter(f => f.statement.kind === 'availability' && f.statement.attemptId === statement.attemptId)
    .sort((a, b) => a.revision - b.revision)
  const last = attempts.at(-1)
  if ((last?.revision ?? 0) !== expectedRevision) return refuse('stale_attempt')
  if (last?.statement.kind === 'availability') {
    const old = last.statement
    if (financeNativeHash({ target: old.target, artifact: old.artifact, recipient: old.recipient, method: old.method })
      !== financeNativeHash({ target: statement.target, artifact: statement.artifact,
        recipient: statement.recipient, method: statement.method })) return refuse('evidence_mismatch')
    if (old.outcome !== 'unknown' && old.outcome !== 'failed') return refuse('attempt_final')
  }
  return expectedRevision + 1
}
/** Longest floor wins. Nothing here releases a hold or establishes deletion permission. */
export function legalRetention(floor: string, inheritedHold: boolean, facts: readonly LegalFact[]): LegalRetention {
  let minimumRetainThrough = floor, legalHold = inheritedHold
  const claims = new Map<string, boolean>()
  for (const fact of [...facts].sort((a, b) => BigInt(a.sequence) < BigInt(b.sequence) ? -1 : 1)) {
    const s = fact.statement
    if (s.kind !== 'retention') continue
    if (s.retainThrough && s.retainThrough > minimumRetainThrough) minimumRetainThrough = s.retainThrough
    if (s.reason === 'legal_hold') legalHold = true
    if (s.reason === 'unpaid_cz_claim' && s.claimReference && !claims.has(s.claimReference)) claims.set(s.claimReference, true)
    if (s.reason === 'cz_claim_settled' && s.claimReference) claims.set(s.claimReference, false)
  }
  return { minimumRetainThrough, legalHold, unresolvedClaims: [...claims].filter(([, open]) => open).map(([id]) => id),
    deletionEligibility: 'not_assessed' }
}
export function legalResponsibility(facts: readonly LegalFact[], target: FinanceNativeLegalTarget,
  referenceId: string | null) {
  const matching = facts.filter(f => f.statement.kind === 'responsibility'
    && f.statement.referenceId === referenceId && financeNativeHash(f.statement.target) === financeNativeHash(target))
  const transaction = matching.find(f => f.statement.kind === 'responsibility' && f.statement.role === 'transaction_responsible')
  const accounting = matching.find(f => f.statement.kind === 'responsibility' && f.statement.role === 'accounting_entry_responsible')
  return { status: transaction && accounting ? 'recorded' as const : 'missing' as const,
    transactionRecordId: transaction?.id ?? null, accountingRecordId: accounting?.id ?? null }
}
/** Recorded observations are not a tax return or a claim of external completeness. */
export function legalAvailability(facts: readonly LegalFact[]) {
  const qualified = facts.filter(f => f.statement.kind === 'availability'
    && (f.statement.outcome === 'transmitted' || f.statement.outcome === 'recipient_available'
      || f.statement.outcome === 'effort_recorded'))
  return { status: qualified.length ? 'recorded_evidence' as const : 'not_evidenced' as const,
    recordIds: qualified.map(f => f.id), taxRecognition: 'not_determined' as const,
    externalCoverage: 'not_assessed' as const }
}

/** Lifecycle derives from persisted preparation/finalization and retained observations, never a success flag. */
export function legalDocumentLifecycle(hasPreparation: boolean, hasFinalization: boolean, facts: readonly LegalFact[]) {
  const latest = new Map<string, LegalFact>()
  for (const f of facts) if (f.statement.kind === 'availability'
    && (!latest.has(f.statement.attemptId) || latest.get(f.statement.attemptId)!.revision < f.revision))
    latest.set(f.statement.attemptId, f)
  const observations = [...latest.values()]
  const observed = observations.some(f => f.statement.kind === 'availability'
    && ['transmitted', 'recipient_available'].includes(f.statement.outcome))
  const unknown = observations.some(f => f.statement.kind === 'availability' && f.statement.outcome === 'unknown'
    && ['existing_transmission', 'recipient_availability', 'reasonable_recipient_effort'].includes(f.statement.method))
  const lifecycle = hasFinalization ? 'issued' as const : !hasPreparation ? 'legacy_unassessed' as const
    : observed ? 'recorded_issue_awaiting_finalization' as const
      : unknown ? 'availability_outcome_unknown' as const : 'prepared' as const
  return { lifecycle, principalAvailability: hasFinalization ? 'issued' as const
    : hasPreparation && !observed && !unknown ? 'not_issued' as const : 'withheld' as const,
  scheduleCoverage: hasFinalization ? 'financial_reader_required' as const : 'pending_preparations' as const }
}
export function requireLegalAvailabilityForFinalization(facts: readonly LegalFact[], ids: readonly string[],
  artifact: unknown, economicDebtorHash: string, issueDate: string): { issueOccurredAt: string } {
  if (!ids.length || new Set(ids).size !== ids.length) return refuse('not_finalizable')
  const selected = ids.map(id => facts.find(f => f.id === id) ?? refuse('not_finalizable'))
  const dates: string[] = []
  for (const fact of selected) {
    const s = fact.statement
    if (s.kind !== 'availability' || !['transmitted', 'recipient_available'].includes(s.outcome)
      || !s.occurredAt || s.occurredAt.slice(0, 10) !== issueDate
      || financeNativeHash(s.artifact) !== financeNativeHash(artifact)
      || s.recipient.economicDebtorHash !== economicDebtorHash) return refuse('not_finalizable')
    dates.push(s.occurredAt)
  }
  const [issueOccurredAt] = dates.sort()
  if (!issueOccurredAt) return refuse('not_finalizable')
  return { issueOccurredAt }
}
