import type { SectionSkill } from './skill.js'

export const codingSessionsSkill: SectionSkill = {
  id: 'coding-sessions',
  section: 'coding-sessions',
  title: 'Coding sessions',
  when: 'Read T3 sessions, launch and organize threads, manage Dev model preferences and inspect retro traces.',
  scopes: { read: ['coding_sessions_read'], change: ['coding_sessions_execute', 'coding_sessions_read'] },
  things: [
    'computer `executorId` ← nessie_agent_config_get (aspect computers, Agents)',
    'thread `threadId` ← nessie_t3_catalog_http_orchestration_shellSnapshot',
    'issuer offer `offerId` ← nessie_retained_import_issuers_list',
    'issuer enrollment `enrollmentId`, `issuerEnrollmentId` ← nessie_retained_import_issuers_list, '
      + 'nessie_retained_issuer_enrollment_request',
    'import grant `grantId` ← nessie_retained_import_grants_list',
    'model preferences `rows`, `expectedRevision` ← nessie_dev_model_preferences_get',
    'retro trace `projectId` ← nessie_project_list (Projects) · `agentId` ← nessie_agent_list (Agents)',
  ],
  links: ['Native Codex and Claude conversations have their own session sources and ids.'],
  rules: [
    'A T3 tool such as nessie_t3_session_rpc_orchestration_launchThread takes the original operation’s input as '
      + '`arguments`: read its schema first with nessie_coding_session_schema_get, whose `toolName` is the tool’s '
      + 'name without its nessie prefix.',
    'Use nessie_dev_thread_organize or nessie_dev_thread_group for an admitted live T3 session. '
      + 'The main session for an in-progress ticket or a ticket in review stays open.',
    'No tool here lists `environmentId`; the catalog reads take it beside `executorId`.',
    'Retry nessie_t3_session_rpc_orchestration_launchThread only with the exact input and command id; an '
      + 'unknown outcome is not permission to launch again.',
    'Human verification, enrollment approval and native confirmation are the person’s; the retained-import tools '
      + 'request and read them.',
  ],
  elsewhere: [
    { section: 'agents', for: 'Computers and agents (nessie_agent_list, nessie_agent_config_get)' },
    { section: 'projects', for: 'Projects, quality readiness and remembered corrections (nessie_project_list)' },
  ],
  toolSetHash: 'fa43169f71041254',
}
