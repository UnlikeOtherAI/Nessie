import { parseCalendarInvite } from '@nessie/agent-mail'
import { listEvents, respondToEvent, type FetchLike as GoogleFetchLike } from '@nessie/comms-google'
import {
  listMicrosoftEvents,
  respondToMicrosoftEvent,
  type FetchLike as MicrosoftFetchLike,
} from '@nessie/comms-microsoft'
import { safeFetch } from '@nessie/runtime'
import { sendConnectedMailboxMail } from '@nessie/team-admin'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { calendarCredentialFor } from './calendar-credential.js'
import {
  deterministicKey,
} from './m365-mail-shared.js'
import {
  mailActorFor,
  type MailBridgeDependencies,
  readBridgeMessages,
  resolveBridgeAccount,
  serviceDepsFor,
  ThreadLocatorFields,
  validateThreadLocator,
} from './mail-bridge-shared.js'

const CalendarRsvpInputSchema = z.object({
  ...ThreadLocatorFields,
  messageId: z.string().trim().min(1).max(500).optional(),
  inviteUid: z.string().trim().min(1).max(500).optional(),
  response: z.enum(['accept', 'tentative', 'decline']),
}).strict().superRefine(validateThreadLocator)

const toMicrosoftRsvpResponse = (response: 'accept' | 'tentative' | 'decline') =>
  response === 'accept' ? 'accepted' : response === 'decline' ? 'declined' : 'tentative'

const IMIP_PARTSTAT: Record<'accept' | 'tentative' | 'decline', string> = {
  accept: 'ACCEPTED',
  tentative: 'TENTATIVE',
  decline: 'DECLINED',
}

const formatIcsTimestamp = (date: Date): string =>
  date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')

const extractEmailAddress = (raw: string | null | undefined): string | null => {
  if (!raw) return null
  const bracketed = raw.match(/<([^>\s]+@[^>\s]+)>/)
  if (bracketed?.[1]) return bracketed[1].trim()
  const bare = raw.match(/([^\s<>"']+@[^\s<>"']+)/)
  return bare?.[1]?.trim() ?? null
}

/** Respond accept/tentative/decline to an .ics calendar invite inside an email, with conflict preview. */
export const runMailCalendarRsvpTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
  deps: MailBridgeDependencies = {},
): Promise<ToolExecutionResult> => {
  const args = CalendarRsvpInputSchema.parse(input)
  const member = await resolveActingMember(context)
  const actor = mailActorFor(context, member)
  const account = await resolveBridgeAccount(context, actor, args)

  const { threadRef, messages } = await readBridgeMessages(context, actor, account, args, deps)
  const targetMessage = args.messageId
    ? messages.find((message) => message.id === args.messageId)
    : [...messages].reverse().find((message) => Boolean(message.calendarInvite))
  const invite = targetMessage?.calendarInvite
    ?? (args.inviteUid
      ? messages.find((message) => message.calendarInvite?.uid === args.inviteUid)?.calendarInvite
      : undefined)

  if (!invite) {
    throw new Error('No calendar invitation (.ics) was found on that email message.')
  }
  if (args.inviteUid && invite.uid !== args.inviteUid) {
    throw new Error(`Calendar invitation uid ${args.inviteUid} was not found on the message.`)
  }

  const startMs = Date.parse(invite.startsAt)
  const endMs = invite.endsAt ? Date.parse(invite.endsAt) : startMs + 60 * 60 * 1000
  const windowMin = new Date(startMs).toISOString()
  const windowMax = new Date(Number.isFinite(endMs) ? endMs : startMs + 60 * 60 * 1000).toISOString()

  let conflicts: Array<{ id: string; title: string; start: string; end: string }> = []
  let dispatchedVia: 'microsoft' | 'google' | 'imip' | null = null
  const fetchImpl = (deps.fetch ?? safeFetch) as unknown as MicrosoftFetchLike & GoogleFetchLike

  if (account.source === 'microsoft' || account.source === 'gmail') {
    let writeCredential: Awaited<ReturnType<typeof calendarCredentialFor>> | null = null
    try {
      writeCredential = await calendarCredentialFor(context, 'calendar.write', member.userId)
    } catch {
      writeCredential = null
    }

    if (writeCredential) {
      const token = writeCredential.credential.accessToken
      if (writeCredential.provider === 'microsoft') {
        const nearby = await listMicrosoftEvents(fetchImpl, token, { timeMin: windowMin, timeMax: windowMax })
        conflicts = nearby
          .filter((event) => !event.free && event.status !== 'cancelled' && event.uid !== invite.uid)
          .map((event) => ({ id: event.id, title: event.title, start: event.start, end: event.end }))
        const targetEvent = nearby.find((event) => event.uid === invite.uid)
        if (targetEvent) {
          await respondToMicrosoftEvent(fetchImpl, token, {
            eventId: targetEvent.id,
            response: toMicrosoftRsvpResponse(args.response),
          })
          dispatchedVia = 'microsoft'
        }
      } else {
        const nearby = await listEvents(fetchImpl, token, { timeMin: windowMin, timeMax: windowMax })
        conflicts = nearby
          .filter((event) => !event.free && event.status !== 'cancelled' && event.uid !== invite.uid)
          .map((event) => ({ id: event.id, title: event.title, start: event.start, end: event.end }))
        const targetEvent = nearby.find((event) => event.uid === invite.uid)
        if (targetEvent) {
          await respondToEvent(fetchImpl, token, {
            eventId: targetEvent.id,
            response: toMicrosoftRsvpResponse(args.response),
            selfEmail: writeCredential.externalUserId,
          })
          dispatchedVia = 'google'
        }
      }
    }
  } else {
    try {
      const readCredential = await calendarCredentialFor(context, 'calendar.read', member.userId)
      const token = readCredential.credential.accessToken
      const nearby = readCredential.provider === 'microsoft'
        ? await listMicrosoftEvents(fetchImpl, token, { timeMin: windowMin, timeMax: windowMax })
        : await listEvents(fetchImpl, token, { timeMin: windowMin, timeMax: windowMax })
      conflicts = nearby
        .filter((event) => !event.free && event.status !== 'cancelled' && event.uid !== invite.uid)
        .map((event) => ({ id: event.id, title: event.title, start: event.start, end: event.end }))
    } catch {
      // Conflict check is optional when only a standalone SMTP/IMAP mailbox is connected.
    }
  }

  if (!dispatchedVia && account.source === 'mailbox') {
    if (!account.canSend) {
      throw new Error('This mailbox is not permitted to send email replies.')
    }
    const organizerEmail = extractEmailAddress(invite.organizer) ?? extractEmailAddress(targetMessage?.from)
    if (!organizerEmail) {
      throw new Error('This invitation has no organizer email address to send an iMIP RSVP reply to.')
    }
    const safeUid = invite.uid.replace(/[\r\n]+/g, ' ')
    const safeSummary = invite.summary.replace(/[\r\n]+/g, ' ')
    const icsReply = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//UnlikeOtherAI//Nessie//EN',
      'METHOD:REPLY',
      'BEGIN:VEVENT',
      `UID:${safeUid}`,
      `DTSTAMP:${formatIcsTimestamp(new Date())}`,
      `ATTENDEE;PARTSTAT=${IMIP_PARTSTAT[args.response]}:mailto:${account.address}`,
      `SUMMARY:${safeSummary}`,
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ].join('\r\n')
    const parsedCheck = parseCalendarInvite(icsReply, account.address)
    if (!parsedCheck) {
      throw new Error('Failed to build a valid iMIP calendar reply.')
    }
    await sendConnectedMailboxMail(
      context.prisma,
      actor,
      account.id,
      {
        idempotencyKey: deterministicKey('mail-rsvp', context, {
          accountId: account.id,
          uid: safeUid,
          response: args.response,
        }),
        to: [organizerEmail],
        subject: `${args.response === 'accept' ? 'Accepted' : args.response === 'decline' ? 'Declined' : 'Tentative'}: ${safeSummary}`.slice(0, 500),
        body: `RSVP: ${IMIP_PARTSTAT[args.response]} for ${safeSummary}`,
        ...(args.folder ? { folder: args.folder } : {}),
        ...(targetMessage?.inReplyTo ? { inReplyTo: targetMessage.inReplyTo } : {}),
      },
      serviceDepsFor(context, deps),
      undefined,
      [{
        filename: 'invite.ics',
        contentType: 'text/calendar; charset=utf-8; method=REPLY',
        content: Buffer.from(icsReply, 'utf8'),
      }],
    )
    dispatchedVia = 'imip'
  }

  if (!dispatchedVia) {
    throw new Error(
      `Could not match event UID ${invite.uid} on the connected calendar. Open the thread in Mail to respond.`,
    )
  }

  return {
    inputSummary: `source=${account.source} response=${args.response} uid=${invite.uid}`,
    outputPreview: JSON.stringify({
      source: account.source,
      accountId: account.id,
      threadRef,
      inviteUid: invite.uid,
      summary: invite.summary,
      startsAt: invite.startsAt,
      endsAt: invite.endsAt,
      response: args.response,
      dispatchedVia,
      conflicts,
    }),
    toolName: 'mail_calendar_rsvp',
  }
}
