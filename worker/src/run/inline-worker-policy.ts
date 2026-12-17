import { CAPABILITY_USE_TOOL_ID } from '@nessie/runtime'

/** Inline discovery workers cannot create further work or call main-loop-only handlers. */
export const INLINE_WORKER_DENIED_TOOL_IDS = new Set([
  'delegate', 'history_lookup', CAPABILITY_USE_TOOL_ID, 'spawn_subtask', 'agent_specialist_delegate',
  'agent_specialist_hire', 'dev_t3_readiness',
  'agent_peer_delegate', 'agent_conversation_send', 'agent_conversation_start', 'agent_conversation_move',
  'agent_handoff',
  'create_goal', 'get_goal', 'update_goal',
  'outcome_job_start', 'outcome_job_open', 'outcome_job_design', 'outcome_job_propose', 'outcome_job_present',
  'outcome_job_approve', 'outcome_job_artifact', 'outcome_job_access_block',
  'outcome_job_save_team', 'outcome_job_finish', 'outcome_job_stop',
])

/**
 * The isolated worker context a capability worker keeps for the run: one per
 * capability and group, so later calls for that group continue its transcript.
 * Null for any call that names no capability (every other inline worker is
 * keyed by its own outer tool call).
 */
export const capabilityWorkerKey = (args: Record<string, unknown>): string | null => {
  const capabilityId = args['capabilityId']
  if (typeof capabilityId !== 'string' || !capabilityId) return null
  const groupId = typeof args['groupId'] === 'string' && args['groupId'] ? args['groupId'] : '-'
  return `capability:${capabilityId}:${groupId}`
}

/** Helpers inherit cancellation; an effort suggestion cannot install a timer. */
export const inlineWorkerSignal = (_suggestedWallclockMs: number, parent?: AbortSignal): AbortSignal =>
  parent ?? new AbortController().signal
