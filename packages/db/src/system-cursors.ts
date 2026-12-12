/**
 * Canonical namespaces for the unified `system_cursors` table.
 *
 * Replaces single-row watermarks, prune timers, monotonic counters, backfill
 * checkpoints, and replay sequence fences with one composite-PK table
 * `(namespace, scope_key)` plus an indexed `group_key` for bulk per-owner
 * invalidation.
 */
export const SYSTEM_CURSOR_NAMESPACE = {
  PUSH_REGISTRATION_GENERATION: 'push_registration_generation',
  REALTIME_PRUNE: 'realtime_prune',
  ENTITY_LINK_BACKFILL: 'entity_link_backfill',
  KNOWLEDGE_CHANGE_JOURNAL_FLOOR: 'knowledge_change_journal_floor',
  UOA_REVOCATION_FEED: 'uoa_revocation_feed',
  LOCAL_INFERENCE_HOST_SEQUENCE: 'local_inference_host_sequence',
  LOCAL_INFERENCE_POLICY_VERSION: 'local_inference_policy_version',
  PLATFORM_BANNER: 'platform_banner',
  EXECUTOR_POLICY_DAILY_SPEND: 'executor_policy_daily_spend',
  SITE_AGENT_SESSION_QUOTA: 'site_agent_session_quota',
  BILLING_ORG_ATTENTION_RECONCILIATION: 'billing_org_attention_reconciliation',
} as const

export type SystemCursorNamespace =
  (typeof SYSTEM_CURSOR_NAMESPACE)[keyof typeof SYSTEM_CURSOR_NAMESPACE]

export const SYSTEM_CURSOR_GLOBAL_KEY = 'global'

export const localInferenceHostSequenceScopeKey = (hostId: string, purpose: string): string =>
  `${hostId}:${purpose}`
