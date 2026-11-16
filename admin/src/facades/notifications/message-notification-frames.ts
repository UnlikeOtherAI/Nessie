/**
 * Reading the realtime frames the open app's message notifications act on.
 * Pure parsing only: what to do with a frame is `useMessageNotifications`'s.
 */

export type MessageCreatedPayload = {
  authorName?: string
  channelId?: string
  contentPreview: string
  /** An organisation announcement (`MessageIsAnnouncementSchema`). */
  isAnnouncement: boolean
  /**
   * Whom the message alerts as mentioned, as its writer resolved them
   * (`MessageMentionUserIdsSchema`). Empty for a frame that names nobody,
   * including one from an older publisher.
   */
  mentionUserIds: string[]
  messageId?: string
  raw: Record<string, unknown>
  rootMessageId?: string
  role?: string
  threadId?: string
}

export type RealtimeEventFrame = {
  data: unknown
  event: string
  ts?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readString = (
  record: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = record[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

const getAuthorName = (payload: Record<string, unknown>): string | undefined => {
  const directName = readString(payload, 'authorName') ?? readString(payload, 'authorDisplayName')
  if (directName) {
    return directName
  }

  const author = payload.author
  if (!isRecord(author)) {
    return undefined
  }

  return readString(author, 'displayName') ?? readString(author, 'name')
}

export const getAuthorUserId = (payload: Record<string, unknown>): string | undefined => {
  const directUserId = readString(payload, 'authorUserId') ?? readString(payload, 'userId')
  if (directUserId) {
    return directUserId
  }

  const author = payload.author
  if (!isRecord(author)) {
    return undefined
  }

  const nestedUserId = readString(author, 'userId')
  if (nestedUserId) {
    return nestedUserId
  }

  const authorKind = readString(author, 'kind') ?? readString(author, 'type')
  return authorKind === 'user' ? readString(author, 'id') : undefined
}

const readStringArray = (record: Record<string, unknown>, key: string): string[] => {
  const value = record[key]
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    : []
}

export const parseRealtimeEvent = (data: string): RealtimeEventFrame | null => {
  try {
    const parsed = JSON.parse(data) as unknown
    if (!isRecord(parsed) || readString(parsed, 'type') !== 'event') {
      return null
    }

    const event = readString(parsed, 'event')
    if (!event || !('data' in parsed)) {
      return null
    }

    return {
      data: parsed.data,
      event,
      ts: readString(parsed, 'ts'),
    }
  } catch {
    return null
  }
}

export const parseMessageCreatedPayload = (data: unknown): MessageCreatedPayload | null => {
  if (!isRecord(data)) {
    return null
  }

  const channelId = readString(data, 'channelId')
  const threadId = readString(data, 'threadId')
  if (!channelId && !threadId) {
    return null
  }

  return {
    authorName: getAuthorName(data),
    channelId,
    contentPreview: readString(data, 'contentPreview') ?? readString(data, 'content') ?? '',
    isAnnouncement: data['isAnnouncement'] === true,
    mentionUserIds: readStringArray(data, 'mentionUserIds'),
    messageId: readString(data, 'messageId'),
    raw: data,
    rootMessageId: readString(data, 'rootMessageId'),
    role: readString(data, 'role'),
    threadId,
  }
}

