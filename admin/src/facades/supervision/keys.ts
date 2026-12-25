// Supervision cache keys (docs/standards/member-supervision.md). Every key
// names the team it was read in, because the mark and the supervisors' read
// are one team's; the rules every keys.ts answers to are in
// src/lib/query-keys.ts.

export const supervisionKeys = {
  all: ['supervision'] as const,
  member: (teamId: string, userId: string) => ['supervision', teamId, 'member', userId] as const,
  conversations: (teamId: string, userId: string) => ['supervision', teamId, 'member', userId, 'conversations'] as const,
  messages: (teamId: string, userId: string, threadId: string) =>
    ['supervision', teamId, 'member', userId, 'conversations', threadId] as const,
  files: (teamId: string, userId: string, threadId: string, messageId: string) =>
    ['supervision', teamId, 'member', userId, 'conversations', threadId, 'files', messageId] as const,
  memories: (teamId: string, userId: string) => ['supervision', teamId, 'member', userId, 'memories'] as const,
  channel: (teamId: string, channelId: string) => ['supervision', teamId, 'channel', channelId] as const,
}
