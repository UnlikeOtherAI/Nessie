/** The step executors accepted by authoring and offered to an agent. */
export const WORKFLOW_EXECUTABLE_STEP_TYPE_IDS = [
  'agent', 'agent_task', 'classify', 'environment_launch', 'message_send', 'tool', 'tool_call', 'transform',
] as const
