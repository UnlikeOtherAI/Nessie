import type { PhoneCall, PrismaClient } from '@prisma/client'
import { personalGuestAvailability, requestPersonalGuestBooking, resolvePersonalVoiceGuest,
  PersonalGuestBooking, PersonalGuestWindow, type PersonalVoiceGuestBinding } from '@nessie/team-admin/personal-guest'
import { phoneBillingGrant } from './phone-paid-admission.js'

const windowProperties = { start: { type: 'string', description: 'RFC3339 date/time with explicit timezone.' },
  end: { type: 'string', description: 'RFC3339 date/time with explicit timezone.' } }
export const personalGuestTelephoneTools = [
  { type: 'function' as const, name: 'owner_availability',
    description: 'Read only busy time ranges on the owner calendar, up to seven days within the next 31 days.',
    parameters: { type: 'object', properties: windowProperties,
      required: ['start', 'end'], additionalProperties: false } },
  { type: 'function' as const, name: 'request_owner_booking',
    description: 'Queue this exact appointment for private owner approval in Nessie. This does not book it.',
    parameters: { type: 'object', properties: { ...windowProperties, title: { type: 'string' } },
      required: ['title', 'start', 'end'], additionalProperties: false } },
]

export const personalGuestTelephoneInstructions = [
  'You are speaking with a verified teammate on the owner’s personal telephone number.',
  'The caller is not the owner. You have no owner-private history, instructions, documents or event details.',
  'owner_availability returns only busy times. request_owner_booking queues private owner review, never a booking.',
  'Ask for missing dates, timezone or appointment title. Never invent a timezone or promise an invitation.',
  'Describe only confirmed tool results. awaiting_owner means the owner must approve in Nessie.',
  'Do not claim access to private events, attendees, calendar titles or any other owner information.',
].join('\n')

/** The caller receives only free/busy or a request receipt; no private review thread/run is read back. */
export const executePersonalGuestTelephoneTool = async (input: {
  prisma: PrismaClient; call: PhoneCall; name: string; args: unknown; toolCallId: string
}): Promise<string> => {
  try {
    const { prisma, call } = input
    if (call.direction !== 'inbound' || call.callerAccessScope !== 'personal_guest' || !call.callerSubject
      || call.callerTokenVersion === null || !call.agentId || !input.toolCallId || input.toolCallId.length > 160) {
      throw new Error('Unavailable')
    }
    const { allocation, grant } = await phoneBillingGrant(prisma, call)
    if (!allocation.personalOwnerSub) throw new Error('Unavailable')
    const binding: PersonalVoiceGuestBinding = { callId: call.id, callerSubject: call.callerSubject,
      callerTokenVersion: call.callerTokenVersion, ownerSubject: allocation.personalOwnerSub,
      bindingRevision: call.bindingRevision, responderId: call.agentId, allocationId: call.allocationId }
    const authorize = async () => {
      const current = await prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })
      const live = await phoneBillingGrant(prisma, current)
      const paid = await prisma.smsOperation.findUnique({ where: { organizationId_key: {
        organizationId: call.organizationId, key: call.id } } })
      if (paid?.kind !== 'voice_call' || (paid.input as Record<string, unknown>).grantId !== grant.id
        || live.grant.id !== grant.id) return null
      return resolvePersonalVoiceGuest(prisma, { organizationId: call.organizationId,
        teamId: call.teamId, binding, active: true })
    }
    const authority = await authorize()
    if (!authority) throw new Error('Unavailable')
    if (input.name === 'owner_availability') {
      const result = await personalGuestAvailability(prisma, { organizationId: call.organizationId,
        teamId: call.teamId, ownerUserId: authority.home.ownerUserId, window: PersonalGuestWindow.parse(input.args),
        authorize: async () => !!await authorize() })
      return JSON.stringify({ ok: true, ...result })
    }
    if (input.name !== 'request_owner_booking') throw new Error('Unavailable')
    const result = await requestPersonalGuestBooking(prisma, { organizationId: call.organizationId,
      teamId: call.teamId, allocationId: call.allocationId, numberId: authority.allocation.numberId,
      ownerUserId: authority.home.ownerUserId, agentId: authority.home.agentId, responderId: call.agentId,
      grantorUserId: authority.home.ownerUserId, channelId: authority.home.id, projectId: authority.home.projectId,
      origin: { kind: 'voice', ...binding, toolCallId: input.toolCallId },
      booking: PersonalGuestBooking.parse(input.args), authorize: async () => !!await authorize() })
    return JSON.stringify({ ok: true, ...result })
  } catch {
    // Neither UOA errors nor owner account/calendar identifiers cross the telephone boundary.
    return JSON.stringify({ ok: false, error: 'This request is unavailable. Nothing was booked.' })
  }
}
