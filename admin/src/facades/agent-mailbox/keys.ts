// Hosted agent-mailbox cache keys. The rules every keys.ts answers to — a
// family root that prefixes its members, and no key spelled as a literal at a
// call site — are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const agentMailboxKeys = {
  all: ['agent-email'] as const,
  options: (agentId: string, localPart?: string) => ['agent-email', 'options', agentId, localPart ?? null] as const,
  search: (agentId: string | undefined, query: string) => ['agent-email', 'search', agentId, query] as const,
  config: () => ['agent-email', 'config'] as const,
  conversation: (agentId: string | undefined, conversationId: string | undefined, filter: string = 'inbox') =>
    ['agent-email', 'conversation', agentId, conversationId, filter] as const,
  conversations: (agentId: string | undefined, filter: string, cursor?: string) =>
    ['agent-email', 'conversations', agentId, filter, cursor ?? null] as const,
  draft: (approvalId: string | undefined) => ['agent-email', 'draft', approvalId] as const,
  mailbox: (agentId: string | undefined) => ['agent-email', 'mailbox', agentId] as const,
}
