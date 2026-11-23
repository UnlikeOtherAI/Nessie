// Hosted agent-mailbox cache keys. The rules every keys.ts answers to — a
// family root that prefixes its members, and no key spelled as a literal at a
// call site — are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const agentMailboxKeys = {
  all: ['agent-email'] as const,
  senders: (agentId: string | undefined) => ['agent-email', 'senders', agentId] as const,
  search: (agentId: string | undefined, query: string) => ['agent-email', 'search', agentId, query] as const,
  config: () => ['agent-email', 'config'] as const,
  conversation: (agentId: string | undefined, conversationId: string | undefined, filter: string = 'inbox') =>
    ['agent-email', 'conversation', agentId, conversationId, filter] as const,
  conversations: (agentId: string | undefined, filter: string, cursor?: string) =>
    ['agent-email', 'conversations', agentId, filter, cursor ?? null] as const,
  draft: (approvalId: string | undefined) => ['agent-email', 'draft', approvalId] as const,
  mailbox: (agentId: string | undefined) => ['agent-email', 'mailbox', agentId] as const,
  /** The reader's own switch for the agent's emails to the people who asked for them. */
  subscription: (agentId: string | undefined) => ['agent-email', 'subscription', agentId] as const,
}
