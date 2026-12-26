// Channel cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

import type { ReferenceListMarker } from '@nessie/schemas'

export const channelKeys = {
  all: ['channels'] as const,
  agentNavigation: ['channels', 'agent-navigation'] as const,
  archived: ['channels', 'archived'] as const,
  navigation: ['channels', 'navigation'] as const,
  locked: ['channels', 'locked'] as const,
  detail: (id?: string) => ['channels', 'detail', id] as const,
  files: (channelId?: string) => ['channels', channelId, 'files'] as const,
  webhooks: (channelId?: string) => ['channels', channelId, 'webhooks'] as const,
  messageSearch: (channelId: string | undefined, query: string) =>
    ['channels', channelId, 'messages', 'search', query] as const,
  inboxUnread: ['channels', 'inbox', 'unread'] as const,
  inboxThreads: (input: { cursor?: string; unread?: boolean } = {}) =>
    ['channels', 'inbox', 'threads', input] as const,
}

export const referenceListKeys = {
  all: ['chat-reference-list'] as const,
  viewer: (generation: string) => [...referenceListKeys.all, generation] as const,
  list: (generation: string, kind: ReferenceListMarker['kind'], messageId: string) =>
    [...referenceListKeys.viewer(generation), kind, messageId] as const,
  detail: (generation: string, kind: ReferenceListMarker['kind'], messageId: string, itemId: string | null) =>
    [...referenceListKeys.list(generation, kind, messageId), itemId] as const,
}
