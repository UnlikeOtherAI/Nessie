import type { ExecutorT3Request, ExecutorT3Result, ExecutorT3Error } from '@nessie/schemas/t3-session'

export type T3LaunchRequest = Extract<ExecutorT3Request, { method: 'orchestration.launchThread' }>
export type T3LaunchReply = Extract<ExecutorT3Result | ExecutorT3Error, { method: 'orchestration.launchThread' }>
/** Receipt evidence is not an original command result. In particular, provider
 * observation does not establish that the launch returned successfully.
 */
export type T3LaunchReceiptEvidence =
  | { state: 'prepared' | 'unknown' }
  | { state: 'admitted'; sourceSequence: string }
  | { state: 'provider_observed'; sourceSequence: string; providerObservationRef: string }
  | { state: 'rejected'; rejectionCode: string }

type Identity = { commandId: string; correlationId: string }
export type T3LaunchReconciliation = Identity & (
  | { outcome: 'terminal'; reply: T3LaunchReply }
  | { outcome: 'not_dispatched'; reason: 'inspection_expired'; retry: 'start_new_command' }
  | { outcome: 'unknown'; evidence: T3LaunchReceiptEvidence | null
    reason: 'transport_unavailable' | 'reply_unavailable' | 'pending'
    retry: 'reconcile_same_command'
    /** A separate freshly admitted read, never evidence of command completion. */
    statusRead: { method: 'orchestration.getThreadProjection'; input: { threadId: string } } | null }
)
export type T3LaunchAttemptDisposition =
  | { disposition: 'unrecorded' }
  | { disposition: 'recorded'; reconciliation: T3LaunchReconciliation }
