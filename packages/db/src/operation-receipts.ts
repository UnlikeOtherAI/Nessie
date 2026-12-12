/**
 * Canonical `scopeKind` discriminators and key builders for the unified
 * `operation_receipts` table.
 *
 * Replaces nine single-purpose idempotency, deduplication, and short-lived
 * operation-claim tables with one indexed table keyed by
 * `(scope_kind, scope_id, operation_key)`.
 */
export const OPERATION_RECEIPT_SCOPE = {
  OUTBOX_EDIT: 'outbox_edit',
  OUTBOX_AGENT_MUTATION: 'outbox_agent_mutation',
  OUTBOX_PREPARE: 'outbox_prepare',
  OUTBOX_REVISION: 'outbox_revision',
  EXECUTOR_FOLDER_SYNC: 'executor_folder_sync',
  INBOUND_EMAIL_SEND: 'inbound_email_send',
  BOARD_WATCH_NOTIFICATION: 'board_watch_notification',
  CRM_WATCH_DELIVERY: 'crm_watch_delivery',
  WEBSITE_CHAT_WELCOME_CLAIM: 'website_chat_welcome_claim',
  EMAIL_TRIGGER_REPLY_OWNER: 'email_trigger_reply_owner',
  AGENT_SPECIALIST_GRAPH: 'agent_specialist_graph',
  AGENT_TRIGGER_SUBJECT_THREAD: 'agent_trigger_subject_thread',
  COMMS_CONV_TRANSLATION_PREF: 'comms_conv_translation_pref',
  DEV_SESSION_PAUSE: 'dev_session_pause',
  DEV_SESSION_SLOT: 'dev_session_slot',
  AGENT_CONVERSATION_SUGGESTIONS: 'agent_conversation_suggestions',
  MCP_CREDENTIAL_FAILURE: 'mcp_credential_failure',
  UOA_REVOCATION_RECEIPT: 'uoa_revocation_receipt',
  KNOWLEDGE_ARCHIVE_FILE_CLEANUP: 'knowledge_archive_file_cleanup',
  AGENT_EMAIL_SUBSCRIPTION: 'agent_email_subscription',
  EMAIL_SIGNATURE_CHOICE: 'email_signature_choice',
  EMAIL_SIGNATURE_VALUES: 'email_signature_values',
  EMAIL_SUPPRESSION: 'email_suppression',
  COMMS_CRM_CREATE_ATTEMPT: 'comms_crm_create_attempt',
  KNOWLEDGE_PAGE_CREATION: 'knowledge_page_creation',
  PUSH_SEND_CLAIM: 'push_send_claim',
  AGENT_CORE_DOCUMENT_MIGRATION: 'agent_core_document_migration',
  COMMS_CONTACT_JUDGEMENT: 'comms_contact_judgement',
  BROWSER_COOKIE_IMPORT: 'browser_cookie_import',
  NEWSLETTER_SUBSCRIBER_ALERT_DELIVERY: 'newsletter_subscriber_alert_delivery',
  MODEL_SUBSCRIPTION_VAULT_TOMBSTONE: 'model_subscription_vault_tombstone',
  T3_PAIRED_LAUNCH_OCCURRENCE: 't3_paired_launch_occurrence',
  SUPERVISION_CHECK_FAILURE: 'supervision_check_failure',
  AUTOMATIC_MEMBERSHIP_GRANT: 'automatic_membership_grant',
  WORKFLOW_STATE_ENTRY: 'workflow_state_entry',
  DOCUMENT_RESEARCH: 'document_research',
  MANDATORY_ACTION_REQUIREMENT: 'mandatory_action_requirement',
  DASHBOARD_EMBED_PLACEMENT: 'dashboard_embed_placement',
  EXECUTOR_FOLDER_SYNC_UPLOAD: 'executor_folder_sync_upload',
  MCP_OAUTH_CLIENT: 'mcp_oauth_client',
  EMAIL_SENDER_RULE: 'email_sender_rule',
  NAMED_EMAIL_SIGNATURE: 'named_email_signature',
  FINANCE_BANK_PROVIDER_CUSTOMER: 'finance_bank_provider_customer',
  TEMPORARY_CONTEXT_SESSION: 'temporary_context_session',
  PRODUCT_WEBHOOK_SECRET: 'product_webhook_secret',
  USER_STATUS: 'user_status',
  NEWSLETTER_SUBSCRIBER_EVENT: 'newsletter_subscriber_event',
  PAYROLL_DETAIL_REQUEST: 'payroll_detail_request',
  NEWSLETTER_ASSET: 'newsletter_asset',
  THOUGHT_LINK: 'thought_link',
  HUBSPOT_SYNC_LINK: 'hubspot_sync_link',
  SMS_OPT_OUT: 'sms_opt_out',
  MAILBOX_SIGNATURE_SETTING: 'mailbox_signature_setting',
  TEAM_INFERENCE_MODEL_AVAILABILITY: 'team_inference_model_availability',
  FAVORITE: 'favorite',
  EMAIL_SIGNATURE_TEMPLATE: 'email_signature_template',
  GMAIL_MAILBOX_AGENT_ACCESS: 'gmail_mailbox_agent_access',
} as const

export type OperationReceiptScope =
  (typeof OPERATION_RECEIPT_SCOPE)[keyof typeof OPERATION_RECEIPT_SCOPE]

export const OPERATION_RECEIPT_GLOBAL_SCOPE_ID = 'global'

export const outboxEditOperationKey = (actorId: string, mutationKey: string): string =>
  `${actorId}:${mutationKey}`

export const outboxAgentMutationScopeId = (teamId: string, agentId: string): string =>
  `${teamId}:${agentId}`

export const websiteChatWelcomeClaimOperationKey = (key: {
  welcomeRevision: number
  sourceHash: string
  targetLanguage: string
  provider: string
  model: string
  policyRevision: number
}): string =>
  [
    String(key.welcomeRevision),
    key.sourceHash,
    key.targetLanguage,
    key.provider,
    key.model,
    String(key.policyRevision),
  ].join('\x1f')
