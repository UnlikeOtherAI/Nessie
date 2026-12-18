import { record, string } from './conversation-model'

const roomActivity = new Set([
  'conversation.updated', 'thread.read', 'channel.read', 'message.new', 'message.updated',
  'message.reply', 'message.reply.meta', 'message.deleted', 'message.disclosure.changed', 'stream.done', 'stream.error',
])

/** Some events (in particular read, deletion and disclosure) name only a thread. The open DM
 * may not have loaded its row yet. Re-read the scoped lists rather than dropping that event. */
export function refreshesConversations(name: string, envelope: unknown, channelId: string, agentId: string) {
  if (name === 'connected' || name === 'realtime.gap') return true
  if (!roomActivity.has(name)) return false
  const data = record(record(envelope).data)
  if (data.channelId && data.channelId !== channelId) return false
  if (name === 'conversation.updated' && data.agentId !== agentId) return false
  return data.channelId === channelId || Boolean(string(data.threadId))
}

export type ConversationActivity = (name: string, envelope: unknown) => void
