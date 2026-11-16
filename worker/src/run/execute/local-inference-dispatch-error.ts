import type { AgentFailureNotice, AgentFailureNoticeKey } from '@nessie/schemas'

import type { LocalInferenceRecipientRefusal } from './local-inference-recipient.js'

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
 * Why a computer was not sent a prompt, as the notice that names the real
 * cause. Only a refused source says "source": who is asking, and whether UOA
 * could be asked, are sign-in matters with their own sentence.
 */
const RECIPIENT_REFUSAL_FAILURES: Readonly<Record<LocalInferenceRecipientRefusal,
  { message: string; notice: AgentFailureNoticeKey }>> = {
    no_owner: { message: 'local_recipient_no_owner', notice: 'local_configuration' },
    sender_refused: { message: 'local_recipient_sender_refused', notice: 'requester_identity' },
    authority_unavailable: { message: 'local_recipient_authority_unavailable', notice: 'identity_authority_unavailable' },
    source_unreadable: { message: 'source_not_allowed', notice: 'local_source_permission' },
    source_unknown_author: { message: 'source_not_allowed', notice: 'local_source_permission' },
    source_other_author: { message: 'source_not_allowed', notice: 'local_source_permission' },
  }

export const localInferenceRecipientError = (reason: LocalInferenceRecipientRefusal): LocalInferenceDispatchError => {
  const failure = RECIPIENT_REFUSAL_FAILURES[reason]
  return new LocalInferenceDispatchError(failure.message, { notice: failure.notice, retryable: false })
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
