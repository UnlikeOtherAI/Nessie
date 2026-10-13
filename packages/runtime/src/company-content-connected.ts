import type { CompanyContentTable } from './company-content-inventory.js'

/** Saved provider comments, feedback, temporary working context and local browser job payloads. */
export const CONNECTED_CONTENT_TABLES: readonly CompanyContentTable[] = [
  {
    model: 'CommsMetaComment', table: 'comms_meta_comments',
    path: [{ column: 'organization_id' }], binary: [],
  },
  {
    model: 'Feedback', table: 'feedback',
    path: [{ column: 'organization_id' }], binary: [],
  },
  {
    model: 'TemporaryContextSession', table: 'temporary_context_sessions',
    path: [{ column: 'organization_id' }], binary: [],
  },
  {
    model: 'SystemToolFeedback', table: 'system_tool_feedback',
    path: [{ column: 'organization_id' }], binary: [],
  },
  {
    model: 'UserStatus', table: 'user_statuses',
    path: [{ column: 'organization_id' }], binary: [],
  },
  {
    model: 'SmsOperation', table: 'sms_operations',
    path: [{ column: 'organization_id' }], binary: [],
  },
  {
    model: 'KelpieJob', table: 'kelpie_jobs',
    path: [{ column: 'organization_id' }], binary: [],
  },
]

