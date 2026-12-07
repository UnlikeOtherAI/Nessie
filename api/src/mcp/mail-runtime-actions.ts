import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { isSelectedTeam } from '@nessie/db'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  MESSAGE_UPLOAD_MAX_BYTES,
  type AuthorizedActionContext,
  type ConnectedMailOrganiseInput,
} from '@nessie/schemas'
import {
  ConnectedMailError,
  listConnectedMailFolders,
  listUserCalendarAccounts,
  loadUserCalendarCredential,
  microsoftClient,
  organiseConnectedMailThreads,
  readConnectedMailAttachment,
  readConnectedMailConversation,
  sendConnectedMailboxMail,
  type Actor,
  type ConnectedMailDeps,
} from '@nessie/team-admin'
import { calendarFetch } from '@nessie/team-admin/google-calendar-transport'

import type { RouteDeps } from '../routes/types.js'
import {
  invalidateConnectedMailSummary,
  publishMailAccountUpdated,
} from '../services/connected-mail-summary-cache.js'
import { loadMailSendFiles } from '../services/mail-send-files.js'
import type { GrantedMailbox } from '../services/mcp-agent/mailbox-grants.js'
import {
  createMailComposeActions,
  type McpMailComposePayload,
  type McpMailSendInput,
} from './mail-runtime-compose.js'

export type { McpMailComposePayload, McpMailSendInput }

const GOOGLE_CALENDAR_API = 'https://www.googleapis.com/calendar/v3'
const GOOGLE_RESPONSE = { accept: 'accepted', tentative: 'tentative', decline: 'declined' } as const
const MS_RESPONSE = { accept: 'accept', tentative: 'tentativelyAccept', decline: 'decline' } as const
const IMIP_PARTSTAT = { accept: 'ACCEPTED', tentative: 'TENTATIVE', decline: 'DECLINED' } as const

export type McpMailUploadInput = {
  filename?: string
  contentType?: string
  contentBase64?: string
  text?: string
  documentId?: string
  attachmentId?: string
}

export type McpMailCalendarConflict = { title: string; start: string; end: string }
type CalendarEventItem = { title: string; start: string; end: string; declined?: boolean }
export type McpMailCalendarWeekReader = (
  actor: AuthorizedActionContext,
  query: { from: string; to: string; people: readonly string[] | null },
) => Promise<{
  ok: boolean
  week?: { people: Array<{ userId: string; events: CalendarEventItem[] }> }
}>

const googleCalendarRsvp = async (
  accessToken: string,
  selfEmail: string,
  invite: { uid: string; startsAt: string; endsAt?: string; summary: string },
  response: 'accepted' | 'tentative' | 'declined',
): Promise<boolean> => {
  const dayMs = 24 * 60 * 60 * 1000
  const startMs = Date.parse(invite.startsAt)
  const endMs = invite.endsAt ? Date.parse(invite.endsAt) : startMs
  const query = new URLSearchParams({
    iCalUID: invite.uid,
    timeMin: new Date(startMs - dayMs).toISOString(),
    timeMax: new Date(endMs + dayMs).toISOString(),
    singleEvents: 'true',
  })
  const headers = { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' }
  const listed = await calendarFetch(`${GOOGLE_CALENDAR_API}/calendars/primary/events?${query}`, { headers })
  if (!listed.ok) return false
  const body = (await listed.json()) as {
    items?: Array<{ id?: string; attendees?: Array<{ email?: string; responseStatus?: string }> }>
  }
  const event = body.items?.[0]
  if (!event?.id || !event.attendees?.some(a => a.email?.toLowerCase() === selfEmail.toLowerCase())) return false
  const attendees = event.attendees.map(attendee =>
    attendee.email?.toLowerCase() === selfEmail.toLowerCase()
      ? { ...attendee, email: selfEmail, responseStatus: response }
      : attendee)
  const eventPath = `${GOOGLE_CALENDAR_API}/calendars/primary/events/${encodeURIComponent(event.id)}?sendUpdates=all`
  const patched = await calendarFetch(eventPath, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ attendees }),
  })
  return patched.ok
}

export const createMailRuntimeActions = (
  deps: RouteDeps,
  context: AuthorizedActionContext,
  actor: Actor,
  readDeps: (signal: AbortSignal) => ConnectedMailDeps,
  resolveUrl: (path: string) => Promise<string | undefined>,
) => ({
  ...createMailComposeActions(deps, context, actor, readDeps, resolveUrl),

  folders: (account: GrantedMailbox, signal: AbortSignal) =>
    listConnectedMailFolders(
      deps.prisma,
      actor,
      { source: account.source, accountId: account.accountId },
      readDeps(signal),
    ),

  attachment: (account: GrantedMailbox, input: {
    threadId: string; messageId: string; attachmentIndex: number; folder?: string
  }, signal: AbortSignal) =>
    readConnectedMailAttachment(deps.prisma, actor, {
      source: account.source,
      accountId: account.accountId,
      ...input,
    }, readDeps(signal)),

  async uploadFile(input: McpMailUploadInput) {
    if (input.documentId || input.attachmentId) {
      const files = await loadMailSendFiles(deps, context, {
        ...(input.documentId ? { documentIds: [input.documentId] } : {}),
        ...(input.attachmentId ? { attachmentIds: [input.attachmentId] } : {}),
      })
      const first = files[0]
      if (!first) throw new ConnectedMailError('NOT_FOUND')
      return {
        ...(input.attachmentId ? { attachmentId: input.attachmentId } : { documentId: input.documentId }),
        filename: first.filename,
        contentType: first.mime,
        sizeBytes: first.bytes.byteLength,
      }
    }
    if (!input.filename || (!input.contentBase64 && input.text === undefined)) {
      throw new ConnectedMailError('UNSUPPORTED_FILTER')
    }
    const bytes = input.contentBase64
      ? Buffer.from(input.contentBase64, 'base64')
      : Buffer.from(input.text ?? '', 'utf8')
    if (bytes.byteLength === 0 || bytes.byteLength > MESSAGE_UPLOAD_MAX_BYTES) {
      throw new ConnectedMailError('RESPONSE_TOO_LARGE')
    }
    const contentType = input.contentType ?? 'application/octet-stream'
    const { attachment } = await deps.fileService.store({
      attribution: attributionFromActorContext(context),
      organizationId: actor.organizationId,
      uploaderId: actor.userId,
      filename: input.filename.slice(0, 240),
      mime: contentType,
      body: Readable.from([bytes]),
      scope: { teamId: actor.teamId },
    })
    return {
      attachmentId: attachment.id,
      filename: attachment.filename,
      contentType: attachment.mime,
      sizeBytes: bytes.byteLength,
    }
  },

  async organise(account: GrantedMailbox, input: ConnectedMailOrganiseInput, signal: AbortSignal) {
    const result = await organiseConnectedMailThreads(deps.prisma, actor, {
      source: account.source,
      accountId: account.accountId,
      ...input,
    }, readDeps(signal))
    invalidateConnectedMailSummary(actor)
    await publishMailAccountUpdated(deps, actor, { accountId: account.accountId, source: account.source })
    return result
  },

  async calendarRsvp(
    account: GrantedMailbox,
    input: {
      threadId: string
      messageId: string
      inviteUid?: string
      response: 'accept' | 'tentative' | 'decline'
      folder?: string
    },
    readWeek: McpMailCalendarWeekReader | undefined,
    signal: AbortSignal,
  ) {
    const serviceDeps = readDeps(signal)
    const conversation = await readConnectedMailConversation(deps.prisma, actor, {
      source: account.source,
      accountId: account.accountId,
      threadId: input.threadId,
      ...(input.folder ? { folder: input.folder } : {}),
    }, serviceDeps)
    const message = conversation.messages.find(item => item.id === input.messageId)
    const invite = message?.calendarInvite
    if (!invite || (input.inviteUid && invite.uid !== input.inviteUid)) {
      throw new ConnectedMailError('NOT_FOUND')
    }
    const conflicts: McpMailCalendarConflict[] = []
    if (readWeek && isSelectedTeam(actor.teamId)) {
      const startMs = Date.parse(invite.startsAt)
      const endMs = invite.endsAt ? Date.parse(invite.endsAt) : startMs + 30 * 60 * 1000
      const week = await readWeek(context, {
        from: new Date(startMs).toISOString(),
        to: new Date(endMs).toISOString(),
        people: [actor.userId],
      })
      if (week.ok && week.week) {
        const selfRow = week.week.people.find(person => person.userId === actor.userId)
        for (const event of selfRow?.events ?? []) {
          if (!event.declined) conflicts.push({ title: event.title, start: event.start, end: event.end })
        }
      }
    }
    let dispatchedVia: 'microsoft' | 'google' | 'imip' | null = null
    const calAccounts = isSelectedTeam(actor.teamId) ? await listUserCalendarAccounts(deps.prisma, actor) : []
    const order = account.source === 'microsoft' ? ['microsoft', 'google'] : ['google', 'microsoft']
    for (const provider of order) {
      const match = calAccounts.find(candidate => candidate.provider === provider && candidate.state === 'connected')
      if (!match) continue
      try {
        const cred = await loadUserCalendarCredential(deps.prisma, {
          organizationId: actor.organizationId,
          teamId: actor.teamId,
          userId: actor.userId,
          connectionId: match.id,
          capabilityId: 'calendar.write',
          encryptionSecret: deps.encryptionKeyRing,
        })
        if (cred.provider === 'microsoft') {
          const filter = encodeURIComponent(`iCalUId eq '${invite.uid.replaceAll("'", "''")}'`)
          const found = await microsoftClient(serviceDeps).mailRequest<{ value?: Array<{ id?: string }> }>(
            cred.credential.accessToken,
            'calendar.findByIcalUid',
            `https://graph.microsoft.com/v1.0/me/events?$filter=${filter}&$select=id`,
          )
          const eventId = found.value?.[0]?.id
          if (eventId) {
            const action = MS_RESPONSE[input.response]
            await microsoftClient(serviceDeps).mailRequest(
              cred.credential.accessToken,
              'calendar.respond',
              `https://graph.microsoft.com/v1.0/me/events/${encodeURIComponent(eventId)}/${action}`,
              { method: 'POST', body: { sendResponse: true } },
            )
            dispatchedVia = 'microsoft'
            break
          }
        } else if (await googleCalendarRsvp(
          cred.credential.accessToken, cred.externalUserId, invite, GOOGLE_RESPONSE[input.response],
        )) {
          dispatchedVia = 'google'
          break
        }
      } catch {
        // Try next calendar provider or iMIP fallback.
      }
    }
    if (!dispatchedVia && invite.organizer && account.source === 'mailbox' && account.canSend !== false) {
      const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
      const ics = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UnlikeOtherAI//Nessie//EN', 'METHOD:REPLY',
        'BEGIN:VEVENT', `UID:${invite.uid}`, `DTSTAMP:${dtStamp}`, `SUMMARY:${invite.summary}`,
        `ATTENDEE;PARTSTAT=${IMIP_PARTSTAT[input.response]}:mailto:${account.address}`,
        'END:VEVENT', 'END:VCALENDAR',
      ].join('\r\n')
      await sendConnectedMailboxMail(
        deps.prisma, actor, account.accountId,
        {
          idempotencyKey: randomUUID(),
          to: [invite.organizer],
          subject: `${GOOGLE_RESPONSE[input.response]}: ${invite.summary}`.slice(0, 500),
          body: `RSVP: ${IMIP_PARTSTAT[input.response]} for ${invite.summary}`,
          inReplyTo: message?.messageId ?? undefined,
        },
        serviceDeps, undefined,
        [{
          filename: 'invite.ics',
          contentType: 'text/calendar; method=REPLY; charset=utf-8',
          content: Buffer.from(ics, 'utf8'),
        }],
      )
      dispatchedVia = 'imip'
    }
    if (!dispatchedVia) throw new ConnectedMailError('CAPABILITY_UNSUPPORTED')
    return { status: GOOGLE_RESPONSE[input.response], dispatchedVia, conflicts }
  },
})

export type McpMailRuntimeActions = ReturnType<typeof createMailRuntimeActions>
