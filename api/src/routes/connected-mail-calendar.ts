import { randomUUID } from 'node:crypto'
import { isSelectedTeam } from '@nessie/db'
import { ConnectedMailConversationParamsSchema, MailCalendarRsvpInputSchema } from '@nessie/schemas'
import {
  listConnectedMailAccounts,
  readConnectedMailConversation,
  respondToMailCalendarEvent,
  sendConnectedMailboxMail,
} from '@nessie/team-admin'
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
  app.post('/api/v1/comms/mail/accounts/:source/:accountId/threads/:threadId/calendar-rsvp', async (request, reply) => {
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
            if (!event.free && Date.parse(event.start) < endMs && Date.parse(event.end) > startMs) {
              conflicts.push({ title: event.title ?? '', start: event.start, end: event.end })
            }
          }
        }
      }
      let dispatchedVia: 'microsoft' | 'google' | 'imip' | null = await respondToMailCalendarEvent(
        prisma, resolved.mailActor, serviceDeps, invite, GOOGLE_RESPONSE[body.response],
      )
      if (!dispatchedVia && invite.organizer && params.source === 'mailbox') {
        const [account] = await listConnectedMailAccounts(prisma, resolved.mailActor, {
          id: params.accountId,
          source: params.source,
        })
        if (account?.canSend) {
          const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
          const safeUid = invite.uid.replace(/[\r\n]+/g, ' ')
          const safeSummary = invite.summary.replace(/[\r\n]+/g, ' ')
          const ics = [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//UnlikeOtherAI//Nessie//EN',
            'METHOD:REPLY',
            'BEGIN:VEVENT',
            `UID:${safeUid}`,
            `DTSTAMP:${dtStamp}`,
            `SUMMARY:${safeSummary}`,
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
              subject: `${body.response === 'accept' ? 'Accepted' : body.response === 'tentative' ? 'Tentative' : 'Declined'}: ${safeSummary}`.slice(0, 500),
              body: `RSVP: ${IMIP_PARTSTAT[body.response]} for ${safeSummary}`,
              inReplyTo: message?.messageId ?? undefined,
            },
            resolved.composeDeps,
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
