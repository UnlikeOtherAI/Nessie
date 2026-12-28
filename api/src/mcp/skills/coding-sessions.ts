import type { SectionSkill } from './skill.js'

export const codingSessionsSkill: SectionSkill = {
  id: 'coding-sessions',
  section: 'coding-sessions',
  title: 'Coding sessions',
  when: 'List, read, start, message, answer, stop and organize T3 sessions on every computer, and model preferences.',
  scopes: { read: ['coding_sessions_read'], change: ['coding_sessions_execute', 'coding_sessions_read'] },
  things: [
    'computer `executorId`, session `threadId` ← nessie_t3_session_list',
    'T3 `project`, `provider`, `model` to start with ← nessie_t3_computer_list',
    'waiting question `requestId` ← nessie_t3_session_get',
    'issuer offer `offerId`, enrollment `enrollmentId`, `issuerEnrollmentId` ← nessie_retained_import_issuers_list, '
      + 'nessie_retained_issuer_enrollment_request',
    'import grant `grantId` ← nessie_retained_import_grants_list',
    'model preferences `rows`, `expectedRevision` ← nessie_dev_model_preferences_get',
    'retro trace `projectId` ← nessie_project_list (Projects) · `agentId` ← nessie_agent_list (Agents)',
  ],
  links: ['These are T3 sessions. Native Codex and Claude conversations are separate, with their own sources and ids.'],
  rules: [
    'Begin with nessie_t3_session_list: it needs no input and covers all computers. Then nessie_t3_session_get, '
      + 'nessie_t3_session_send, nessie_t3_session_answer and nessie_t3_session_stop take a row’s ids; '
      + 'nessie_t3_session_start opens a new session.',
    'nessie_dev_thread_organize settles, archives, snoozes or pins a session and nessie_dev_thread_group groups it, '
      + 'with `target` holding the same ids. A ticket’s main session stays open until its ticket is finished.',
    'A session a ticket controls is continued through its ticket. Approving a command, supplying a secret and '
      + 'confirming an import are the person’s.',
    'The catalog and nessie_t3_session_rpc_orchestration_launchThread are the low-level T3 protocol for an enrolled '
      + 'source: only for what the tools above lack. Read nessie_coding_session_schema_get before `arguments`.',
  ],
  elsewhere: [
    { section: 'agents', for: 'Computers and agents (nessie_agent_list, nessie_agent_config_get)' },
    { section: 'projects', for: 'Projects, quality readiness and remembered corrections (nessie_project_list)' },
  ],
  toolSetHash: 'fa43169f71041254',
}
