import { isCalendarPart, MAX_CALENDAR_BYTES, parseCalendarInvite } from '@nessie/agent-mail'
import type { ConnectedMailCalendarInvite } from '@nessie/schemas'

import { GMAIL_API_BASE, requestJson, type FetchLike } from '../http.js'
import { gmailMimeParts } from './mime-parts.js'

type Part = {
  mimeType?: unknown
  filename?: unknown
  body?: { data?: unknown; size?: unknown; attachmentId?: unknown }
  headers?: { name?: unknown; value?: unknown }[]
  parts?: Part[]
}
type Message = { id?: unknown; payload?: Part }

/** Invitations in one thread are few; this bounds the extra attachment reads. */
const MAX_INVITE_READS = 10

const calendarPart = (root: Part | undefined): Part | null => {
  for (const part of gmailMimeParts(root)) {
    const filename = typeof part.filename === 'string' ? part.filename : ''
    if (!isCalendarPart(typeof part.mimeType === 'string' ? part.mimeType : '', filename)) continue
    if (typeof part.body?.size === 'number' && part.body.size > MAX_CALENDAR_BYTES) continue
    if (typeof part.body?.data === 'string' || typeof part.body?.attachmentId === 'string') return part
  }
  return null
}

/** `Delivered-To` names the mailbox reading, so only its own answer is shown. */
const deliveredTo = (payload: Part | undefined): string | undefined => {
  const header = payload?.headers?.find((entry) =>
    typeof entry.name === 'string' && entry.name.toLowerCase() === 'delivered-to')
  return typeof header?.value === 'string' ? header.value : undefined
}

const readInvite = async (
  fetchImpl: FetchLike, accessToken: string, message: Message, part: Part,
): Promise<ConnectedMailCalendarInvite | null> => {
  try {
    let data = part.body?.data
    if (typeof data !== 'string') {
      const response = await requestJson(
        fetchImpl,
        'attachments.get',
        `${GMAIL_API_BASE}/messages/${encodeURIComponent(String(message.id))}`
          + `/attachments/${encodeURIComponent(String(part.body?.attachmentId))}`,
        {
          headers: { authorization: `Bearer ${accessToken}` },
          maxResponseBytes: MAX_CALENDAR_BYTES * 2,
        },
      )
      data = (response.body as { data?: unknown }).data
    }
    if (typeof data !== 'string' || data.length > MAX_CALENDAR_BYTES * 2) return null
    return parseCalendarInvite(Buffer.from(data, 'base64url'), deliveredTo(message.payload))
  } catch {
    // The invitation only enriches the message; the mail itself stays readable.
    return null
  }
}

/** Adds `calendarInvite` to the newest messages that carry one. */
export const withGmailCalendarInvites = async <T extends object>(
  fetchImpl: FetchLike,
  accessToken: string,
  rawMessages: readonly unknown[],
  projected: T[],
  idOf: (item: T) => string,
): Promise<Array<T & { calendarInvite?: ConnectedMailCalendarInvite }>> => {
  const wanted = new Set(projected.map(idOf))
  const candidates = rawMessages.flatMap((raw) => {
    const message = raw as Message
    const part = typeof message.id === 'string' && wanted.has(message.id) ? calendarPart(message.payload) : null
    return part ? [{ message, part }] : []
  }).slice(-MAX_INVITE_READS)
  const invites = new Map<unknown, ConnectedMailCalendarInvite>()
  for (const { message, part } of candidates) {
    const invite = await readInvite(fetchImpl, accessToken, message, part)
    if (invite) invites.set(message.id, invite)
  }
  return projected.map((item) => {
    const calendarInvite = invites.get(idOf(item))
    return calendarInvite ? { ...item, calendarInvite } : item
  })
}
