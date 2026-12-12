/** The step executors accepted by authoring and offered to an agent. */
export const WORKFLOW_EXECUTABLE_STEP_TYPE_IDS = [
  'agent', 'agent_task', 'classify', 'environment_launch', 'message_send', 'tool', 'tool_call', 'transform',
] as const

/** Persisted workflow failure reason, also readable by non-UI clients. */
export const WORKFLOW_SERVICE_AGENT_STEP_REASON =
  'This workflow runs as a service. A person must start the workflow to run this agent step.'
