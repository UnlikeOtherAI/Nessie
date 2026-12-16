import type { SectionSkill } from './skill.js'

export const codingSessionsSkill: SectionSkill = {
  id: 'coding-sessions',
  section: 'coding-sessions',
  title: 'Coding sessions',
  when: 'Read T3 sessions, launch threads, request retained imports, and manage Dev model preferences.',
  scopes: { read: ['coding_sessions_read'], change: ['coding_sessions_execute', 'coding_sessions_read'] },
  things: [
    'computer `executorId` ← nessie_agent_config_get (aspect computers, Agents)',
    'thread `threadId` ← nessie_t3_catalog_http_orchestration_shellSnapshot',
    'issuer offer `offerId` ← nessie_retained_import_issuers_list',
    'issuer enrollment `enrollmentId`, `issuerEnrollmentId` ← nessie_retained_import_issuers_list, '
      + 'nessie_retained_issuer_enrollment_request',
    'import grant `grantId` ← nessie_retained_import_grants_list',
    'model preferences `rows`, `expectedRevision` ← nessie_dev_model_preferences_get',
  ],
  rules: [
    'A T3 tool such as nessie_t3_session_rpc_orchestration_launchThread takes the original operation’s input as '
      + '`arguments`: read its schema first with nessie_coding_session_schema_get, whose `toolName` is the tool’s '
      + 'name without its nessie prefix.',
    'No tool here lists `environmentId`; the catalog reads take it beside `executorId`.',
    'Retry nessie_t3_session_rpc_orchestration_launchThread only with the exact input and command id; an '
      + 'unknown outcome is not permission to launch again.',
    'Human verification, enrollment approval and native confirmation are the person’s; the retained-import tools '
      + 'request and read them.',
    'nessie_dev_model_preferences_set requires team management permission; pass `expectedRevision` to guard concurrent edits.',
  ],
  elsewhere: [
    { section: 'agents', for: 'Computers and their ids (nessie_agent_config_get)' },
  ],
  toolSetHash: 'c93c2968e0568a6a',
}
