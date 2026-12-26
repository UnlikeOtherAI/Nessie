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
  organiseConnectedMailThreads,
  readConnectedMailAttachment,
  readConnectedMailConversation,
  respondToMailCalendarEvent,
  sendConnectedMailboxMail,
  type Actor,
  type ConnectedMailDeps,
} from '@nessie/team-admin'

import type { McpCalendarRuntime } from './calendar-runtime.js'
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

const GOOGLE_RESPONSE = { accept: 'accepted', tentative: 'tentative', decline: 'declined' } as const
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
export type McpMailCalendarWeekReader = McpCalendarRuntime['week']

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
      allowImipSend?: boolean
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
          if (!event.free && Date.parse(event.start) < endMs && Date.parse(event.end) > startMs) {
            conflicts.push({ title: event.title ?? '', start: event.start, end: event.end })
          }
        }
      }
    }
    let dispatchedVia: 'microsoft' | 'google' | 'imip' | null = await respondToMailCalendarEvent(
      deps.prisma, actor, serviceDeps, invite, GOOGLE_RESPONSE[input.response],
    )
    if (!dispatchedVia && input.allowImipSend !== false && invite.organizer && account.source === 'mailbox' && account.canSend !== false) {
      const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
      const safeUid = invite.uid.replace(/[\r\n]+/g, ' ')
      const safeSummary = invite.summary.replace(/[\r\n]+/g, ' ')
      const ics = [
        'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//UnlikeOtherAI//Nessie//EN', 'METHOD:REPLY',
        'BEGIN:VEVENT', `UID:${safeUid}`, `DTSTAMP:${dtStamp}`, `SUMMARY:${safeSummary}`,
        `ATTENDEE;PARTSTAT=${IMIP_PARTSTAT[input.response]}:mailto:${account.address}`,
        'END:VEVENT', 'END:VCALENDAR',
      ].join('\r\n')
      await sendConnectedMailboxMail(
        deps.prisma, actor, account.accountId,
        {
          idempotencyKey: randomUUID(),
          to: [invite.organizer],
          subject: `${GOOGLE_RESPONSE[input.response]}: ${safeSummary}`.slice(0, 500),
          body: `RSVP: ${IMIP_PARTSTAT[input.response]} for ${safeSummary}`,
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
