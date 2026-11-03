import { isRecord } from './contract.js'

export type SiteAgentConversationSummary = {
  id: string; title: string; updatedAt: string; activityVersion: number; readVersion: number
}
export type SiteAgentChatState = {
  conversationId: string | null; busy: boolean; targetLocked: boolean; unreadCount: number
}
export type SiteAgentChatCommand =
  | { action: 'list'; cursor?: string }
  | { action: 'new' }
  | { action: 'stop' }
  | { action: 'open'; conversationId: string }
  | { action: 'read'; conversationId: string; throughVersion: number }
export type SiteAgentChatResult = { ok: boolean; conversations?: SiteAgentConversationSummary[]
  nextCursor?: string | null; unreadCount?: number; displayedVersion?: number }
export type ChatControl =
  | { type: 'chat-command'; requestId: string; command: SiteAgentChatCommand }
  | { type: 'chat-result'; requestId: string; result: SiteAgentChatResult }
  | { type: 'chat-state'; state: SiteAgentChatState }
  | { type: 'present-page'; requestId: string }
  | { type: 'page-presented'; requestId: string; ok: boolean }
  | { type: 'release-page' | 'page-revoked'; requestId: string }

const uuid = (value: unknown): value is string => typeof value === 'string'
  && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const keys = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).every((key) => allowed.includes(key))
const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0
export const readChatCommand = (value: unknown): SiteAgentChatCommand | null => {
  if (!isRecord(value)) return null
  if (value.action === 'list') return keys(value, ['action', 'cursor'])
    && (value.cursor === undefined || (typeof value.cursor === 'string' && value.cursor.length <= 256))
    ? value as SiteAgentChatCommand : null
  if (['new', 'stop'].includes(String(value.action)) && keys(value, ['action'])) {
    return value as SiteAgentChatCommand
  }
  if (value.action === 'read') return uuid(value.conversationId) && count(value.throughVersion)
    && keys(value, ['action', 'conversationId', 'throughVersion']) ? value as SiteAgentChatCommand : null
  return value.action === 'open' && uuid(value.conversationId)
    && keys(value, ['action', 'conversationId']) ? value as SiteAgentChatCommand : null
}
export const readChatState = (value: unknown): SiteAgentChatState | null => isRecord(value)
  && keys(value, ['conversationId', 'busy', 'targetLocked', 'unreadCount'])
  && (value.conversationId === null || uuid(value.conversationId))
  && typeof value.busy === 'boolean' && typeof value.targetLocked === 'boolean' && count(value.unreadCount)
  ? value as SiteAgentChatState : null
export const readChatResult = (value: unknown): SiteAgentChatResult | null => {
  if (!isRecord(value) || !keys(value, ['ok', 'conversations', 'nextCursor', 'unreadCount', 'displayedVersion']) || typeof value.ok !== 'boolean') return null
  if (value.conversations !== undefined && (!Array.isArray(value.conversations) || value.conversations.length > 50
    || !value.conversations.every((item: unknown) => isRecord(item)
      && keys(item, ['id', 'title', 'updatedAt', 'activityVersion', 'readVersion'])
      && uuid(item.id) && typeof item.title === 'string' && item.title.length <= 120
      && typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt))
      && count(item.activityVersion) && count(item.readVersion)
      && Number(item.readVersion) <= Number(item.activityVersion)))) return null
  if (value.nextCursor !== undefined && value.nextCursor !== null
    && (typeof value.nextCursor !== 'string' || value.nextCursor.length > 256)) return null
  if (value.unreadCount !== undefined && !count(value.unreadCount)) return null
  if (value.displayedVersion !== undefined && !count(value.displayedVersion)) return null
  return value as SiteAgentChatResult
}
/** The enclosing embed parser already checked the channel, document, sequence and byte bound. */
export const readChatControl = (value: Record<string, unknown>, header: readonly string[]): ChatControl | null => {
  if (value.type === 'chat-state') return keys(value, [...header, 'state']) && readChatState(value.state)
    ? value as ChatControl : null
  if (!uuid(value.requestId)) return null
  if (value.type === 'chat-command') return keys(value, [...header, 'requestId', 'command'])
    && readChatCommand(value.command) ? value as ChatControl : null
  if (value.type === 'chat-result') return keys(value, [...header, 'requestId', 'result'])
    && readChatResult(value.result) ? value as ChatControl : null
  if (value.type === 'page-presented') return keys(value, [...header, 'requestId', 'ok'])
    && typeof value.ok === 'boolean' ? value as ChatControl : null
  return ['present-page', 'release-page', 'page-revoked'].includes(String(value.type))
    && keys(value, [...header, 'requestId']) ? value as ChatControl : null
}
