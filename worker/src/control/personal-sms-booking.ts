import type { PrismaClient } from '@prisma/client'
import { requestPersonalGuestBooking, type PersonalGuestBookingInput } from '@nessie/team-admin/personal-guest'
export { PERSONAL_SMS_BOOKING_PURPOSE,
  personalGuestBookingToolAllowed as personalSmsBookingToolAllowed } from '@nessie/team-admin/personal-guest'

export const requestPersonalSmsBooking = (prisma: PrismaClient, input: {
  receiptId: string; organizationId: string; teamId: string; allocationId: string; numberId: string
  ownerUserId: string; agentId: string; responderId: string; grantorUserId: string; delegateRevision: string
  channelId: string; threadId: string; projectId: string | null; booking: PersonalGuestBookingInput
  authorize: () => Promise<boolean>
}) => requestPersonalGuestBooking(prisma, { ...input,
  origin: { kind: 'sms', receiptId: input.receiptId, delegateRevision: input.delegateRevision } })
