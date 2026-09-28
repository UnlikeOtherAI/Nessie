/** Inline discovery workers cannot create further work or call main-loop-only handlers. */
export const INLINE_WORKER_DENIED_TOOL_IDS = new Set([
  'delegate', 'history_lookup', 'spawn_subtask', 'agent_specialist_delegate',
  'agent_peer_delegate', 'agent_conversation_start', 'agent_handoff',
])

export const inlineWorkerSignal = (maxWallclockMs: number, parent?: AbortSignal): AbortSignal => {
  const deadline = AbortSignal.timeout(maxWallclockMs)
  return parent ? AbortSignal.any([parent, deadline]) : deadline
}
