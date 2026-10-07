/** Inline discovery workers cannot create further work or call main-loop-only handlers. */
export const INLINE_WORKER_DENIED_TOOL_IDS = new Set([
  'delegate', 'history_lookup', 'spawn_subtask', 'agent_specialist_delegate',
  'agent_peer_delegate', 'agent_conversation_send', 'agent_conversation_start', 'agent_handoff',
  'create_goal', 'get_goal', 'update_goal',
  'outcome_job_start', 'outcome_job_open', 'outcome_job_design', 'outcome_job_propose', 'outcome_job_present',
  'outcome_job_approve', 'outcome_job_artifact', 'outcome_job_access_block',
  'outcome_job_save_team', 'outcome_job_finish', 'outcome_job_stop',
  'create_goal', 'get_goal', 'update_goal',
])

export const inlineWorkerSignal = (maxWallclockMs: number, parent?: AbortSignal): AbortSignal => {
  const deadline = AbortSignal.timeout(maxWallclockMs)
  return parent ? AbortSignal.any([parent, deadline]) : deadline
}
