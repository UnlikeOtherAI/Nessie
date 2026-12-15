/** Names accepted by deployment configuration and background job ownership. */
export const API_SECTION_NAMES = [
  'identity', 'messaging', 'agents', 'tasks', 'knowledge', 'comms', 'workflows',
  'executors', 'integrations', 'inference', 'billing-platform', 'finance', 'tables',
] as const

export type ApiSectionName = typeof API_SECTION_NAMES[number]
