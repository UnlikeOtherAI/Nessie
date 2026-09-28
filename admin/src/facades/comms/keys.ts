export const customerCommsKeys = {
  all: ['customer-comms'] as const,
  conversations: (filters: Record<string, string>) => ['customer-comms', 'conversations', filters] as const,
  conversation: (id: string) => ['customer-comms', 'conversation', id] as const,
  messages: (id: string) => ['customer-comms', 'messages', id] as const,
  endpoints: () => ['customer-comms', 'endpoints'] as const,
  assignees: (id: string) => ['customer-comms', 'assignees', id] as const,
  grants: (id: string) => ['customer-comms', 'grants', id] as const,
  grantCandidates: (id: string) => ['customer-comms', 'grant-candidates', id] as const,
  endpointAgents: (id: string) => ['customer-comms', 'endpoint-agents', id] as const,
  endpointAgentCandidates: (id: string) => ['customer-comms', 'endpoint-agent-candidates', id] as const,
  metaStatus: () => ['customer-comms', 'meta', 'status'] as const,
  metaConnectSession: (id: string) => ['customer-comms', 'meta', 'connect', id] as const,
}
