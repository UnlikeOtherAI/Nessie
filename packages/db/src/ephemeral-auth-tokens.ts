/**
 * Canonical `kind` discriminators for the unified `ephemeral_auth_tokens` table.
 *
 * Replaces single-purpose short-lived OAuth state, challenge, nonce, replay,
 * bootstrap token, verification proof, and leased text cache tables with one
 * TTL-indexed table keyed by `(kind, lookup_key)`.
 */
export const EPHEMERAL_TOKEN_KIND = {
  PUBLIC_FORM_CHALLENGE: 'public_form_challenge',
  FINANCE_PAYSLIP_VERIFICATION: 'finance_payslip_verification',
  EXECUTOR_DAEMON_CHALLENGE: 'executor_daemon_challenge',
  EXECUTOR_PERSONAL_INFERENCE_CHALLENGE: 'executor_personal_inference_challenge',
  EXECUTOR_T3_PROOF_REPLAY: 'executor_t3_proof_replay',
  BOOTSTRAP_TOKEN: 'bootstrap_token',
  MESSAGE_CARD_TEXT: 'message_card_text',
  BOARD_SOURCE_OAUTH_STATE: 'board_source_oauth_state',
  MCP_OAUTH_STATE: 'mcp_oauth_state',
  COMMS_OAUTH_STATE: 'comms_oauth_state',
  COMMS_IMPORT_SOURCE_SESSION: 'comms_import_source_session',
  SECRET_REVEAL_VERIFICATION: 'secret_reveal_verification',
  SITE_AGENT_HOST_HANDOFF: 'site_agent_host_handoff',
  SITE_AGENT_HOST_ASSERTION: 'site_agent_host_assertion',
  EXECUTOR_ENROLLMENT: 'executor_enrollment',
  COMMS_META_CONNECT_SESSION: 'comms_meta_connect_session',
  LOCAL_INFERENCE_CHALLENGE: 'local_inference_challenge',
  EXECUTOR_T3_ISSUER_OFFER: 'executor_t3_issuer_offer',
  AGENT_REFRESH_TOKEN_RETIREMENT: 'agent_refresh_token_retirement',
  SITE_AGENT_PAGE_OBSERVATION: 'site_agent_page_observation',
} as const

export type EphemeralTokenKind =
  (typeof EPHEMERAL_TOKEN_KIND)[keyof typeof EPHEMERAL_TOKEN_KIND]
