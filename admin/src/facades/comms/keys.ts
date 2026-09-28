export const commsKeys = {
  all: ['comms'] as const,
  conversations: (filters: Record<string, string>) => ['comms', 'conversations', filters] as const,
  conversation: (id: string) => ['comms', 'conversation', id] as const,
  messages: (id: string) => ['comms', 'messages', id] as const,
  endpoints: () => ['comms', 'endpoints'] as const,
  assignees: (id: string) => ['comms', 'assignees', id] as const,
  grants: (id: string) => ['comms', 'grants', id] as const,
  grantCandidates: (id: string) => ['comms', 'grant-candidates', id] as const,
}
