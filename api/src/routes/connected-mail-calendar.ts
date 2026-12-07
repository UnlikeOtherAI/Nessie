import { randomUUID } from 'node:crypto'
import { listEvents, respondToEvent } from '@nessie/comms-google'
import { respondToMicrosoftEvent } from '@nessie/comms-microsoft'
import { isSelectedTeam } from '@nessie/db'
import { ConnectedMailConversationParamsSchema, MailCalendarRsvpInputSchema } from '@nessie/schemas'
import {
  listConnectedMailAccounts,
  listUserCalendarAccounts,
  loadUserCalendarCredential,
  microsoftClient,
  readConnectedMailConversation,
  sendConnectedMailboxMail,
} from '@nessie/team-admin'
import { calendarFetch } from '@nessie/team-admin/google-calendar-transport'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readTeamWeekForPerson } from '../services/team-calendar.js'
import type { RouteDeps } from './types.js'
import type { ConnectedMailBridgeOptions } from './connected-mail-bridges.js'

const GOOGLE_RESPONSE = {
  accept: 'accepted',
  tentative: 'tentative',
  decline: 'declined',
} as const

const IMIP_PARTSTAT = {
  accept: 'ACCEPTED',
  tentative: 'TENTATIVE',
  decline: 'DECLINED',
} as const

export const registerConnectedMailCalendarRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: ConnectedMailBridgeOptions,
): void => {
  const { prisma } = deps
  const { actor, requireMutation, fail, serviceDeps, noStore } = options
  app.post('/api/mail/accounts/:source/:accountId/threads/:threadId/calendar-rsvp', async (request, reply) => {
    const resolved = actor(request, reply)
    if (!resolved || !requireMutation(request, reply)) return reply
    const params = parseInput(ConnectedMailConversationParamsSchema, request.params, reply, 'params')
    const body = parseInput(MailCalendarRsvpInputSchema, request.body, reply)
    if (!params || !body) return reply
    noStore(reply)
    try {
      const conversation = await readConnectedMailConversation(
        prisma,
        resolved.mailActor,
        { ...params, ...(body.folder ? { folder: body.folder } : {}) },
        serviceDeps,
      )
      const message = conversation.messages.find((item) => item.id === body.messageId)
      const invite = message?.calendarInvite
      if (!invite || (body.inviteUid && invite.uid !== body.inviteUid)) {
        return sendApiError(reply, 404, 'INVITE_NOT_FOUND', 'Calendar invitation not found on this message')
      }
      const conflicts: Array<{ title: string; start: string; end: string }> = []
      if (isSelectedTeam(resolved.mailActor.teamId)) {
        const startMs = Date.parse(invite.startsAt)
        const endMs = invite.endsAt ? Date.parse(invite.endsAt) : startMs + 30 * 60 * 1000
        const week = await readTeamWeekForPerson(
          {
            prisma,
            encryptionKeyRing: deps.encryptionKeyRing,
            uoaAssuranceResolver: deps.uoaAssuranceResolver,
            taskVisibilityFor: deps.taskVisibilityFor,
          },
          resolved.context,
          {
            from: new Date(startMs).toISOString(),
            to: new Date(endMs).toISOString(),
            people: [resolved.mailActor.userId],
          },
        )
        if (week.ok) {
          const selfRow = week.week.people.find((person) => person.userId === resolved.mailActor.userId)
          for (const event of selfRow?.events ?? []) {
            if (!event.declined) {
              conflicts.push({ title: event.title, start: event.start, end: event.end })
            }
          }
        }
      }
      let dispatchedVia: 'microsoft' | 'google' | 'imip' | null = null
      const calAccounts = isSelectedTeam(resolved.mailActor.teamId)
        ? await listUserCalendarAccounts(prisma, resolved.mailActor)
        : []
      const preferredOrder = params.source === 'microsoft' ? ['microsoft', 'google'] : ['google', 'microsoft']
      for (const provider of preferredOrder) {
        const match = calAccounts.find((candidate) => candidate.provider === provider && candidate.state === 'connected')
        if (!match) continue
        try {
          const credential = await loadUserCalendarCredential(prisma, {
            organizationId: resolved.mailActor.organizationId,
            teamId: resolved.mailActor.teamId,
            userId: resolved.mailActor.userId,
            connectionId: match.id,
            capabilityId: 'calendar.write',
            encryptionSecret: deps.encryptionKeyRing,
          })
          if (credential.provider === 'microsoft') {
            const found = await microsoftClient(serviceDeps).mailRequest<{ value?: Array<{ id?: string }> }>(
              credential.credential.accessToken,
              'calendar.findByIcalUid',
              `https://graph.microsoft.com/v1.0/me/events?$filter=${encodeURIComponent(`iCalUId eq '${invite.uid.replaceAll("'", "''")}'`)}&$select=id`,
            )
            const eventId = found.value?.[0]?.id
            if (eventId) {
              await respondToMicrosoftEvent(calendarFetch, credential.credential.accessToken, {
                eventId,
                response: GOOGLE_RESPONSE[body.response],
              })
              dispatchedVia = 'microsoft'
              break
            }
          } else {
            const events = await listEvents(calendarFetch, credential.credential.accessToken, {
              timeMin: new Date(Date.parse(invite.startsAt) - 24 * 60 * 60 * 1000).toISOString(),
              timeMax: new Date(Date.parse(invite.endsAt ?? invite.startsAt) + 24 * 60 * 60 * 1000).toISOString(),
              query: invite.summary,
            })
            const event = events.find((candidate) => candidate.iCalUid === invite.uid) ?? events[0]
            if (event) {
              await respondToEvent(calendarFetch, credential.credential.accessToken, {
                eventId: event.id,
                response: GOOGLE_RESPONSE[body.response],
                selfEmail: credential.externalUserId,
              })
              dispatchedVia = 'google'
              break
            }
          }
        } catch {
          // Fall back cleanly if the calendar provider could not match the invitation event.
        }
      }
      if (!dispatchedVia && invite.organizer && params.source === 'mailbox') {
        const [account] = await listConnectedMailAccounts(prisma, resolved.mailActor, {
          id: params.accountId,
          source: params.source,
        })
        if (account?.canSend) {
          const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
          const ics = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//UnlikeOtherAI//Nessie//EN',
            'METHOD:REPLY',
            'BEGIN:VEVENT',
            `UID:${invite.uid}`,
            `DTSTAMP:${dtStamp}`,
            `SUMMARY:${invite.summary}`,
            `ATTENDEE;PARTSTAT=${IMIP_PARTSTAT[body.response]}:mailto:${account.address}`,
            'END:VEVENT',
            'END:VCALENDAR',
          ].join('\r\n')
          await sendConnectedMailboxMail(
            prisma,
            resolved.mailActor,
            params.accountId,
            {
              idempotencyKey: randomUUID(),
              to: [invite.organizer],
              subject: `${body.response === 'accept' ? 'Accepted' : body.response === 'tentative' ? 'Tentative' : 'Declined'}: ${invite.summary}`.slice(0, 500),
              body: `RSVP: ${IMIP_PARTSTAT[body.response]} for ${invite.summary}`,
              inReplyTo: message?.messageId ?? undefined,
            },
            serviceDeps,
            undefined,
            [{ filename: 'invite.ics', contentType: 'text/calendar; method=REPLY; charset=utf-8', content: Buffer.from(ics, 'utf8') }],
          )
          dispatchedVia = 'imip'
        }
      }
      if (!dispatchedVia) {
        return sendApiError(
          reply,
          409,
          'CALENDAR_RSVP_UNAVAILABLE',
          'Connect your calendar or reply from a mailbox that supports RSVP.',
        )
      }
      return createApiResponse({
        status: GOOGLE_RESPONSE[body.response],
        dispatchedVia,
        conflicts,
      })
    } catch (error) {
      return fail(reply, error)
    }
  })
}
