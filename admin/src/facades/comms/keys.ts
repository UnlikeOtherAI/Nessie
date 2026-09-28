export const commsKeys = {
  all: ['comms'] as const,
  conversations: (filters: Record<string, string>) => ['comms', 'conversations', filters] as const,
  conversation: (id: string) => ['comms', 'conversation', id] as const,
  endpoints: () => ['comms', 'endpoints'] as const,
  assignees: (id: string) => ['comms', 'assignees', id] as const,
}
