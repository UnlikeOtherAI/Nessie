import type { CompanyContentTable } from './company-content-inventory.js'

export const COMMUNICATIONS_CONTENT_TABLES: readonly CompanyContentTable[] = [
  {
    model: 'Channel', table: 'channels',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Thread', table: 'threads',
    path: [
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'Message', table: 'messages',
    path: [
      { column: 'thread_id', target: 'threads' },
      { column: 'channel_id', target: 'channels' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentMailboxMessage', table: 'agent_mailbox_messages',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsEvent', table: 'comms_events',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'EmailConversation', table: 'email_conversations',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'EmailMessage', table: 'email_messages',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'VoiceToolCall', table: 'voice_tool_calls',
    path: [
      { column: 'voice_session_id', target: 'voice_sessions' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'AgentConversationSuggestions', table: 'agent_conversation_suggestions',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsMessage', table: 'comms_messages',
    path: [
      { column: 'conversation_id', target: 'comms_conversations' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsActivity', table: 'comms_activities',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsCrmAuthority', table: 'comms_crm_authorities',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsContact', table: 'comms_contacts',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsContactIdentity', table: 'comms_contact_identities',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsContactRecordLink', table: 'comms_contact_record_links',
    path: [
      { column: 'contact_id', target: 'comms_contacts' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsContactSuggestion', table: 'comms_contact_suggestions',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsContactJudgement', table: 'comms_contact_judgements',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsContactMerge', table: 'comms_contact_merges',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsCustomerImportBatch', table: 'comms_customer_import_batches',
    path: [
      { column: 'organization_id' },
    ],
    binary: [],
  },
  {
    model: 'CommsCustomerImportRow', table: 'comms_customer_import_rows',
    path: [
      { column: 'batch_id', target: 'comms_customer_import_batches' },
      { column: 'organization_id' },
    ],
    binary: [],
  },
]

