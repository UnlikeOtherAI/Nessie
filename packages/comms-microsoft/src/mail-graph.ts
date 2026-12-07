import type { MicrosoftGraphClient, MicrosoftMessage } from './client.js'
import { assertGraphPageUrl, MICROSOFT_GRAPH_BASE } from './http.js'

export const MAIL_MESSAGES = `${MICROSOFT_GRAPH_BASE}/me/messages`
export const MAIL_FOLDERS = `${MICROSOFT_GRAPH_BASE}/me/mailFolders`
export const IMMUTABLE_MAIL_IDS = 'IdType="ImmutableId"'
export const mailPathId = (id: string): string => {
  if (!id || id === '.' || id === '..') throw new Error('[comms-microsoft] Invalid Outlook resource ID')
  return encodeURIComponent(id)
}
export const messagePath = (id: string): string => `${MAIL_MESSAGES}/${mailPathId(id)}`
export const mailQuery = (url: string, params: Record<string, string>): string =>
  `${url}?${new URLSearchParams(params)}`
export const filterString = (value: string): string => `'${value.replaceAll("'", "''")}'`
export const conversationFilter = (id: string): string => `conversationId eq ${filterString(id)}`

export type MailPage<T> = { value?: T[]; '@odata.nextLink'?: string }
export type GraphMailMessage = MicrosoftMessage & {
  '@odata.type'?: string
  categories?: string[]
  isRead?: boolean
  isDraft?: boolean
  flag?: { flagStatus?: string }
  hasAttachments?: boolean
  replyTo?: MicrosoftMessage['toRecipients']
  internetMessageHeaders?: { name?: string; value?: string }[]
  attachments?: GraphMailAttachment[]
  'attachments@odata.nextLink'?: string
  event?: GraphMailEvent | null
  meetingMessageType?: string
}

export type GraphMailAttachment = {
  '@odata.type'?: string
  id?: string
  name?: string
  contentType?: string
  contentId?: string
  size?: number
  isInline?: boolean
  contentBytes?: string
}

export type GraphMailEvent = {
  id?: string
  iCalUId?: string
  subject?: string
  start?: { dateTime?: string; timeZone?: string }
  end?: { dateTime?: string; timeZone?: string }
  location?: { displayName?: string }
  organizer?: MicrosoftMessage['from']
  responseStatus?: { response?: string }
}

export const MAIL_PAGE_LIMIT = 20

export async function* mailPages<T>(
  client: MicrosoftGraphClient, accessToken: string, url: string, operation: string,
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): AsyncGenerator<MailPage<T>> {
  const pathname = new URL(url).pathname
  const seen = new Set<string>()
  for (let count = 0; url && count < MAIL_PAGE_LIMIT; count += 1) {
    const safe = assertGraphPageUrl(url)
    const address = new URL(safe)
    if (address.pathname !== pathname || seen.has(safe)) {
      throw new Error('[comms-microsoft] Graph returned an invalid mail continuation')
    }
    seen.add(safe)
    const page = await client.mailRequest<MailPage<T>>(accessToken, operation, safe, {
      headers: { Prefer: IMMUTABLE_MAIL_IDS, ...headers },
      ...(signal ? { signal } : {}),
    })
    yield page
    url = page['@odata.nextLink'] ?? ''
  }
}

export const receivedAt = (message: MicrosoftMessage): string | null => {
  const time = Date.parse(message.receivedDateTime ?? message.sentDateTime ?? '')
  return Number.isFinite(time) ? new Date(time).toISOString() : null
}

export const newestFirst = (left: MicrosoftMessage, right: MicrosoftMessage): number =>
  (receivedAt(right) ?? '').localeCompare(receivedAt(left) ?? '')
  || (left.id ?? '').localeCompare(right.id ?? '')

export const mailCount = (count?: number): number =>
  count !== undefined && Number.isSafeInteger(count) && count >= 0 ? count : 0
