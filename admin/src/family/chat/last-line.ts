import { agentMessageDisplayText } from '../../i18n/agent-failure-notice'
import type { AgentRecord, ThreadMessageRecord } from '../../lib/api-client'

/**
 * The line a chat's row shows: its newest readable message, as one line of
 * plain text, and who wrote it. A message this person may not read, or a
 * deleted one, shows nothing rather than an older line in its place, which
 * would say something newer exists.
 */
export type ChatLastLine = { author: 'me' | 'someone' | null; name: string | null; text: string } | null

export const plainLine = (content: string): string => {
  const line = content.split('\n').map((part) => part.trim()).find(Boolean) ?? ''
  return line
    .replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|`|~~)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** A message as its conversation shows it, as one line: a server notice in words, never its key. */
export const messageLine = (message: ThreadMessageRecord): string => plainLine(agentMessageDisplayText(message))

export const chatLastLine = (input: {
  agents: readonly AgentRecord[]
  messages: readonly ThreadMessageRecord[]
  meUserId: string
}): ChatLastLine => {
  const newest = [...input.messages].reverse().find((message) => message.role !== 'system' && !message.rootMessageId)
  if (!newest || newest.deletedAt || newest.restricted) return null
  const text = messageLine(newest)
  if (!text && !newest.attachmentCount) return null
  const mine = !newest.agentId && (newest.userId ?? newest.author?.id) === input.meUserId
  const name = newest.agentId
    ? input.agents.find((agent) => agent.id === newest.agentId)?.name ?? null
    : newest.author?.displayName?.trim().split(/\s+/)[0] ?? null
  return { author: mine ? 'me' : 'someone', name: mine ? null : name, text }
}
