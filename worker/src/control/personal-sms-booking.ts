import type { PrismaClient } from '@prisma/client'
import { SmsDomainError } from '@nessie/team-admin'
import { buildAgentActorContext, startAgentRun } from './agent-run-start.js'
import { captureClientsReplyBillingOrigin } from './clients-reply-billing.js'
import { personalSmsInferenceKey } from './personal-sms-inference.js'
import { PersonalSmsBooking, validatePersonalSmsWindow, type PersonalSmsBookingInput } from './personal-sms-guest-calendar.js'

export const PERSONAL_SMS_BOOKING_PURPOSE = 'personal_sms.booking_request'

/** The request creates private owner review, never a calendar event or a guest-owned run. */
export const requestPersonalSmsBooking = async (prisma: PrismaClient, input: {
  receiptId: string; organizationId: string; teamId: string; allocationId: string; numberId: string
  ownerUserId: string; agentId: string; responderId: string; grantorUserId: string; delegateRevision: string
  channelId: string; threadId: string; projectId: string | null; booking: PersonalSmsBookingInput
  authorize: () => Promise<boolean>
}): Promise<{ status: 'awaiting_owner'; requestId: string }> => {
  const booking = PersonalSmsBooking.parse(input.booking)
  validatePersonalSmsWindow({ start: booking.start, end: booking.end })
  if (Date.parse(booking.end) - Date.parse(booking.start) > 8 * 60 * 60_000) {
    throw new SmsDomainError('SMS_BOOKING_TOO_LONG')
  }
  if (!await input.authorize()) throw new SmsDomainError('SMS_BOOKING_AUTHORITY_UNAVAILABLE')
  const owner = await captureClientsReplyBillingOrigin(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, grantorUserId: input.ownerUserId })
  if (!owner?.uoaIdentity) throw new SmsDomainError('SMS_BOOKING_OWNER_UNAVAILABLE')
  const key = personalSmsInferenceKey(`booking:${input.receiptId}`)
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`
    const existing = await tx.smsOperation.findUnique({ where: { organizationId_key: {
      organizationId: input.organizationId, key } } })
    if (existing) return
    // This isolated thread is reachable in the owner's PA Conversations list.
    // The guest's SMS renderer never reads it or any approval/run output.
    const thread = await tx.thread.create({ data: { channelId: input.channelId, agentId: input.agentId,
      startedByUserId: input.ownerUserId, title: 'SMS scheduling request',
      metadata: { personalSmsBookingReceiptId: input.receiptId } } })
    const kickoff = await tx.message.create({ data: { threadId: thread.id, role: 'system',
      content: 'A verified teammate requested this calendar booking by personal SMS. '
        + 'Call calendar_event_create with exactly the following JSON. The owner must approve it in Nessie. '
        + 'Do not read private events, contact anyone, change these fields, or claim booking before approval.\n'
        + JSON.stringify(booking), metadata: { personalSmsBookingReceiptId: input.receiptId } } })
    const actorContext = buildAgentActorContext({ ...input, threadId: thread.id,
      effectiveUserId: input.ownerUserId, uoaIdentity: owner.uoaIdentity, source: PERSONAL_SMS_BOOKING_PURPOSE })
    const run = await startAgentRun(tx, { ...input, threadId: thread.id, messageId: kickoff.id, actorContext,
      purpose: 'Ask the owner to confirm a teammate’s SMS scheduling request' })
    await tx.smsOperation.create({ data: { organizationId: input.organizationId, key,
      numberId: input.numberId, actorUserId: input.grantorUserId, kind: 'personal_booking', state: 'claimed',
      input: { receiptId: input.receiptId, allocationId: input.allocationId, agentId: input.agentId,
        responderId: input.responderId, threadId: thread.id, runId: run.runId,
        delegateRevision: input.delegateRevision, booking } } })
  })
  return { status: 'awaiting_owner', requestId: key }
}

/** Even a valid approval cannot expand this request into other owner tools or changed event fields. */
export const personalSmsBookingToolAllowed = (toolName: string, args: Record<string, unknown>, booking: unknown) => {
  if (toolName === 'tool_catalog') return true
  if (toolName !== 'calendar_event_create') return false
  const expected = PersonalSmsBooking.safeParse(booking)
  const actual = PersonalSmsBooking.safeParse(args)
  return expected.success && actual.success && expected.data.title === actual.data.title
    && expected.data.start === actual.data.start && expected.data.end === actual.data.end
}
