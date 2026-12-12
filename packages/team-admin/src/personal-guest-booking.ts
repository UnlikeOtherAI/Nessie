import type { PrismaClient } from '@prisma/client'
import { parsePhoneVoiceBinding } from '@nessie/db'
import { personalSmsOwnerHome, personalSmsScope } from './personal-sms-scope.js'
import { SmsDomainError, lockSmsNumber } from './sms-domain.js'
import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { captureRunBillingOrigin } from './run-billing-origin.js'
import { createHash } from 'node:crypto'
import { PersonalGuestBooking, validatePersonalGuestWindow, type PersonalGuestBookingInput } from './personal-guest-calendar.js'

export const PERSONAL_SMS_BOOKING_PURPOSE = 'personal_sms.booking_request'
export const PERSONAL_VOICE_BOOKING_PURPOSE = 'personal_voice.booking_request'
export const isPersonalGuestBookingPurpose = (purpose: string | undefined) =>
  purpose === PERSONAL_SMS_BOOKING_PURPOSE || purpose === PERSONAL_VOICE_BOOKING_PURPOSE
export const personalGuestBookingKind = (purpose: string | undefined) =>
  purpose === PERSONAL_VOICE_BOOKING_PURPOSE ? 'personal_voice_booking' : 'personal_booking'
export type PersonalGuestBookingOrigin =
  | { kind: 'sms'; receiptId: string; delegateRevision: string }
  | { kind: 'voice'; callId: string; toolCallId: string; callerSubject: string; callerTokenVersion: number
    ownerSubject: string; bindingRevision: number }

export const personalGuestBookingKey = (origin: PersonalGuestBookingOrigin): string => {
  const source = origin.kind === 'sms' ? `personal-sms-inference:booking:${origin.receiptId}`
    : JSON.stringify(['personal-voice-booking', origin.callId, origin.toolCallId])
  const hex = createHash('sha256').update(source).digest('hex').slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`
}

/** The request creates private owner review, never a calendar event or a guest-owned run. */
export const requestPersonalGuestBooking = async (prisma: PrismaClient, input: {
  origin: PersonalGuestBookingOrigin; organizationId: string; teamId: string; allocationId: string; numberId: string
  ownerUserId: string; agentId: string; responderId: string; grantorUserId: string
  channelId: string; projectId: string | null; booking: PersonalGuestBookingInput
  authorize: () => Promise<boolean>
}): Promise<{ status: 'awaiting_owner'; requestId: string }> => {
  const booking = PersonalGuestBooking.parse(input.booking)
  validatePersonalGuestWindow({ start: booking.start, end: booking.end })
  if (Date.parse(booking.end) - Date.parse(booking.start) > 8 * 60 * 60_000) {
    throw new SmsDomainError('SMS_BOOKING_TOO_LONG')
  }
  if (!await input.authorize()) throw new SmsDomainError('SMS_BOOKING_AUTHORITY_UNAVAILABLE')
  const owner = await captureRunBillingOrigin(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, grantorUserId: input.ownerUserId })
  const identity = owner?.uoaIdentity
  if (!identity) throw new SmsDomainError('SMS_BOOKING_OWNER_UNAVAILABLE')
  const key = personalGuestBookingKey(input.origin)
  const purpose = input.origin.kind === 'sms' ? PERSONAL_SMS_BOOKING_PURPOSE : PERSONAL_VOICE_BOOKING_PURPOSE
  const source = input.origin.kind === 'sms' ? 'SMS' : 'telephone'
  const sourceBinding = input.origin.kind === 'sms'
    ? { receiptId: input.origin.receiptId, delegateRevision: input.origin.delegateRevision }
    : { callId: input.origin.callId, toolCallId: input.origin.toolCallId, callerSubject: input.origin.callerSubject,
      callerTokenVersion: input.origin.callerTokenVersion, ownerSubject: input.origin.ownerSubject,
      bindingRevision: input.origin.bindingRevision }
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
    const home = await personalSmsOwnerHome(tx, { organizationId: input.organizationId,
      teamId: input.teamId, ownerSubject: identity.subject })
    if (!home || home.ownerUserId !== input.ownerUserId || home.agentId !== input.agentId
      || home.id !== input.channelId || home.projectId !== input.projectId
      || (input.origin.kind === 'voice' && input.origin.ownerSubject !== identity.subject)) {
      throw new SmsDomainError('GUEST_BOOKING_BINDING_CHANGED')
    }
    const existing = await tx.smsOperation.findUnique({ where: { organizationId_key: {
      organizationId: input.organizationId, key } } })
    if (existing) {
      const saved = existing.input as Record<string, unknown>
      if (existing.kind !== personalGuestBookingKind(purpose) || saved.allocationId !== input.allocationId
        || saved.responderId !== input.responderId || saved.agentId !== input.agentId
        || Object.entries(sourceBinding).some(([field, value]) => saved[field] !== value)
        || !personalGuestBookingToolAllowed('calendar_event_create', booking, saved.booking)) {
        throw new SmsDomainError('GUEST_BOOKING_BINDING_CHANGED')
      }
      return
    }
    await lockSmsNumber(tx, input.numberId)
    const allocation = await tx.smsAllocation.findFirst({
      where: { id: input.allocationId, numberId: input.numberId, endedAt: null,
        personalOwnerSub: identity.subject,
        endpoint: { organizationId: input.organizationId, teamId: input.teamId } },
      include: { endpoint: true, number: true },
    })
    if (!allocation) throw new SmsDomainError('GUEST_BOOKING_BINDING_CHANGED')
    const origin = input.origin
    if (origin.kind === 'sms') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
      const [receipt, delegate] = await Promise.all([
        tx.smsReceipt.findFirst({ where: { id: origin.receiptId, allocationId: allocation.id } }),
        tx.commsEndpointAgentAccess.findFirst({ where: { endpointId: allocation.endpointId,
          agentId: input.responderId, grantedByUserId: input.grantorUserId,
          mode: 'auto', updatedAt: new Date(origin.delegateRevision) } }),
      ])
      if (!receipt || personalSmsScope(receipt, allocation) !== 'personal_guest' || !delegate) {
        throw new SmsDomainError('GUEST_BOOKING_BINDING_CHANGED')
      }
    } else {
      const call = await tx.phoneCall.findFirst({ where: { id: origin.callId, allocationId: allocation.id,
        organizationId: input.organizationId, teamId: input.teamId,
        direction: 'inbound', callerAccessScope: 'personal_guest', callerSubject: origin.callerSubject,
        callerTokenVersion: origin.callerTokenVersion, agentId: input.responderId,
        bindingRevision: origin.bindingRevision,
        endedAt: null, billingState: 'reserved', callerProofExpiresAt: { gt: new Date() } },
      select: { id: true } })
      const binding = parsePhoneVoiceBinding(allocation.voiceBinding)
      if (!call || !allocation.number.voiceAllowed || (binding
        ? !binding.inboundEnabled || binding.agentId !== input.responderId
          || binding.revision !== origin.bindingRevision
        : input.agentId !== input.responderId)) {
        throw new SmsDomainError('GUEST_BOOKING_BINDING_CHANGED')
      }
    }
    if (input.origin.kind === 'voice') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`voice-bookings:${input.origin.callId}`}))`
      const count = await tx.smsOperation.count({ where: { organizationId: input.organizationId,
        kind: 'personal_voice_booking', input: { path: ['callId'], equals: input.origin.callId } } })
      if (count >= 3) throw new SmsDomainError('GUEST_BOOKING_LIMIT')
      const dailyKey = `voice-bookings:${input.allocationId}:${input.origin.callerSubject}`
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${dailyKey}))`
      const daily = await tx.smsOperation.count({ where: { organizationId: input.organizationId,
        kind: 'personal_voice_booking', createdAt: { gte: new Date(Date.now() - 24 * 60 * 60_000) }, AND: [
          { input: { path: ['allocationId'], equals: input.allocationId } },
          { input: { path: ['callerSubject'], equals: input.origin.callerSubject } },
        ] } })
      if (daily >= 30) throw new SmsDomainError('GUEST_BOOKING_LIMIT')
    }
    const sourceKey = { guestBookingAllocationId: allocation.id, guestBookingKind: origin.kind }
    const trigger = await tx.agentTrigger.upsert({
      where: { guestBookingAllocationId_guestBookingKind: sourceKey },
      create: { ...sourceKey, agentId: input.agentId, type: 'event' },
      update: {},
      select: { id: true, agentId: true, enabled: true, status: true },
    })
    if (trigger.agentId !== input.agentId || !trigger.enabled || trigger.status !== 'active') {
      throw new SmsDomainError('GUEST_BOOKING_BINDING_CHANGED')
    }
    const deliveredAt = new Date()
    const delivery = await tx.agentTriggerDelivery.create({ data: {
      id: key, triggerId: trigger.id, dedupeKey: key, source: purpose,
      status: 'delivered', deliveredAt,
      payload: { actorId: input.ownerUserId, organizationId: input.organizationId, teamId: input.teamId,
        uoaSubject: identity.subject, responderId: input.responderId,
        ...(origin.kind === 'sms' ? { receiptId: origin.receiptId } : { callId: origin.callId }) },
    }, select: { id: true } })
    await tx.agentTrigger.update({ where: { id: trigger.id }, data: { lastFiredAt: deliveredAt } })
    // This isolated thread is reachable in the owner's PA Conversations list.
    // The guest's SMS renderer never reads it or any approval/run output.
    const thread = await tx.thread.create({ data: { channelId: input.channelId, agentId: input.agentId,
      startedByUserId: input.ownerUserId, title: `${source === 'SMS' ? source : 'Telephone'} scheduling request`,
      metadata: { personalGuestBookingRequestId: key } } })
    const kickoff = await tx.message.create({ data: { threadId: thread.id, role: 'system',
      content: `A verified teammate requested this calendar booking by personal ${source}. `
        + 'Call calendar_event_create with exactly the following JSON. The owner must approve it in Nessie. '
        + 'Do not read private events, contact anyone, change these fields, or claim booking before approval.\n'
        + JSON.stringify(booking), metadata: { personalGuestBookingRequestId: key } } })
    const actorContext = buildAgentActorContext({ ...input, threadId: thread.id,
      effectiveUserId: input.ownerUserId, uoaIdentity: identity, source: purpose })
    const run = await startAgentRun(tx, { ...input, threadId: thread.id, messageId: kickoff.id, actorContext,
      triggerId: trigger.id, triggerDeliveryId: delivery.id,
      purpose: `Ask the owner to confirm a teammate’s ${source} scheduling request` })
    await tx.smsOperation.create({ data: { organizationId: input.organizationId, key,
      numberId: input.numberId, actorUserId: input.grantorUserId, kind: personalGuestBookingKind(purpose), state: 'claimed',
      input: { ...sourceBinding, allocationId: input.allocationId, agentId: input.agentId,
        responderId: input.responderId, threadId: thread.id, runId: run.runId,
        booking } } })
  })
  return { status: 'awaiting_owner', requestId: key }
}

/** Even a valid approval cannot expand this request into other owner tools or changed event fields. */
export const personalGuestBookingToolAllowed = (toolName: string, args: Record<string, unknown>, booking: unknown) => {
  if (toolName === 'tool_catalog') return true
  if (toolName !== 'calendar_event_create') return false
  const expected = PersonalGuestBooking.safeParse(booking)
  const actual = PersonalGuestBooking.safeParse(args)
  return expected.success && actual.success && expected.data.title === actual.data.title
    && expected.data.start === actual.data.start && expected.data.end === actual.data.end
}
