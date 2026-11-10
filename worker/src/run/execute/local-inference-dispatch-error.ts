import type { AgentFailureNotice, AgentFailureNoticeKey } from '@nessie/schemas'

/** Closed host failures map to stable keys, never provider prose. */
const HOST_FAILURE_NOTICES: Readonly<Record<string, { notice: AgentFailureNoticeKey; retryable: boolean }>> = {
  source_not_allowed: { retryable: false, notice: 'local_source_permission' },
  endpoint_unavailable: { retryable: true, notice: 'local_endpoint_unavailable' },
  endpoint_protocol_error: { retryable: false, notice: 'local_endpoint_protocol' },
  endpoint_response_too_large: { retryable: false, notice: 'local_response_too_large' },
  endpoint_model_changed: { retryable: false, notice: 'local_configuration' },
  endpoint_configuration_missing: { retryable: false, notice: 'local_configuration' },
  endpoint_configuration_invalid: { retryable: false, notice: 'local_configuration' },
  endpoint_context_exceeds_served: { retryable: false, notice: 'local_configuration' },
  model_missing: { retryable: false, notice: 'local_configuration' },
  context_too_large: { retryable: false, notice: 'local_context_overflow' },
  unsupported_capability: { retryable: false, notice: 'local_configuration' },
  local_inference_delivery_failed: { retryable: true, notice: 'local_inference' },
  local_inference_receipt_failed: { retryable: true, notice: 'local_inference' },
  local_inference_host_failed: { retryable: true, notice: 'local_inference' },
}

/**
 * A local-lane failure the person can act on: `notice` is the stable key rendered
 * in the conversation, `retryable` whether another immediate attempt could
 * reasonably succeed (a server that was restarting) or only repeat the refusal.
 */
export class LocalInferenceDispatchError extends Error {
  override readonly name = 'LocalInferenceDispatchError'
  readonly notice: AgentFailureNoticeKey
  readonly retryable: boolean
  /** What the notice names: a CLI engine, the computer it is on and its sign-in command. */
  readonly noticeDetail: Pick<AgentFailureNotice, 'subject' | 'computer' | 'command'>

  constructor(message: string, options: {
    notice?: AgentFailureNoticeKey; retryable?: boolean;
    noticeDetail?: Pick<AgentFailureNotice, 'subject' | 'computer' | 'command'>
  } = {}) {
    super(message)
    const known = HOST_FAILURE_NOTICES[message]
    this.notice = options.notice ?? known?.notice ?? 'local_inference'
    this.retryable = options.retryable ?? known?.retryable ?? false
    this.noticeDetail = options.noticeDetail ?? {}
  }
}

/** Capacity reservation is not acceptance; a delivery lease is not the model's deadline. */
export const localInferenceExpiryError = (attempt: {
  acceptedAt: Date | null; deadlineAt: Date; leaseExpiresAt: Date | null;
  terminalAt: Date | null; failureReason: string | null;
} | null): LocalInferenceDispatchError => {
  // Older rows labelled both expiry causes deadline_exceeded. Their recorded
  // terminal time still proves when only the delivery lease had expired.
  const leaseExpired = attempt?.failureReason === 'lease_expired' || Boolean(attempt?.terminalAt
    && attempt.leaseExpiresAt && attempt.leaseExpiresAt <= attempt.terminalAt
    && attempt.terminalAt < attempt.deadlineAt)
  const accepted = Boolean(attempt?.acceptedAt)
  const notice: AgentFailureNoticeKey = leaseExpired
    ? accepted ? 'local_connection_lost' : 'local_receipt_missing'
    : accepted ? 'local_generation_deadline' : 'local_pickup_deadline'
  return new LocalInferenceDispatchError('The local inference attempt timed out.', { notice })
}
