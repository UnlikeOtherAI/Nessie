// Thread cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

const ticketWork = (threadId?: string) => ['threads', threadId, 'ticket-work'] as const

export const threadKeys = {
  // The unread/activity projection across every thread. Read-marker writes
  // patch their one cached card; other activity changes refresh this key because
  // they can move records across keyset page boundaries.
  activityRoot: ['threads', 'activity'] as const,
  activity: (unreadOnly = false) =>
    ['threads', 'activity', { unreadOnly }] as const,
  unreadMessages: ['threads', 'unread-messages'] as const,
  unreadMessagesInChannel: (channelId: string) => ['threads', 'unread-messages', channelId] as const,
  // One thread read as a conversation record — the read behind a conversation
  // card and the conversation header's title. Several cards pointing at the
  // same thread share this key, so a feed full of references polls once.
  conversation: (threadId?: string) => ['threads', threadId, 'conversation'] as const,
  // What reports into the conversation, for its DM's person. Under the record's
  // key, so whatever refetches the record (`conversation.updated`) refetches this.
  conversationSources: (threadId?: string) => ['threads', threadId, 'conversation', 'sources'] as const,
  documentStream: (threadId: string | undefined, sessionId: string) =>
    ['threads', threadId, 'documentStreams', sessionId] as const,
  documentStreams: (threadId?: string) =>
    ['threads', threadId, 'documentStreams'] as const,
  message: (threadId?: string, messageId?: string) =>
    ['threads', threadId, 'message', messageId] as const,
  cardText: (threadId: string, messageId: string, generation: string, revision: string, locale: string) =>
    ['threads', threadId, 'message', messageId, 'card-text', generation, revision, locale] as const,
  messages: (threadId?: string) => ['threads', threadId, 'messages'] as const,
  reminders: (threadId?: string) => ['threads', threadId, 'reminders'] as const,
  replies: (threadId?: string) => ['threads', threadId, 'replies'] as const,
  repliesOf: (threadId?: string, rootMessageId?: string) =>
    ['threads', threadId, 'replies', rootMessageId] as const,
  runThinking: (threadId: string | undefined, runId: string | null) =>
    ['threads', threadId, 'runs', runId, 'thinking'] as const,
  // Whether the thread is a ticket's work thread, and whether the viewer may
  // write in it (docs/standards/ticket-work.md → "The work thread").
  ticketWork,
  ticketWorkInChannel: (threadId?: string, channelId?: string) => [...ticketWork(threadId), channelId] as const,
}

/**
 * A message can be in the conversation, read separately as an open thread's
 * root, or on a replies page. Change events identify the message and thread
 * but do not carry the root id, so refresh the replies under that thread.
 */
export const changedMessageKeys = (threadId: string | undefined, messageId: string) =>
  [threadKeys.messages(threadId), threadKeys.message(threadId, messageId), threadKeys.replies(threadId)] as const
