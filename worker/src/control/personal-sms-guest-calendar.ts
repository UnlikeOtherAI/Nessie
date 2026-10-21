import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { getGoogleCapability } from '@nessie/schemas'
import { loadUserGoogleCommsCredential } from '@nessie/team-admin'
import { queryFreeBusy } from '@nessie/comms-google'
import { resolveWorkerAtRestKeyRing } from '../at-rest-key-ring.js'
import { calendarFetch } from '../google-calendar-transport.js'

export const PersonalSmsWindow = z.object({ start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }) }).strict()
export const PersonalSmsBooking = PersonalSmsWindow.extend({ title: z.string().trim().min(1).max(200) })
export type PersonalSmsBookingInput = z.infer<typeof PersonalSmsBooking>

/** A bounded future window is structural validation, never intent interpretation. */
export const validatePersonalSmsWindow = (input: unknown, now = Date.now()) => {
  const value = PersonalSmsWindow.parse(input)
  const start = Date.parse(value.start)
  const end = Date.parse(value.end)
  if (start < now - 60_000 || end <= start || end - start > 7 * 24 * 60 * 60_000
    || end > now + 31 * 24 * 60 * 60_000) throw new Error('SMS_CALENDAR_WINDOW_UNAVAILABLE')
  return value
}

/** Only busy times leave this service. No event reader, attendee lookup or arbitrary calendar selector exists. */
export const personalSmsGuestAvailability = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; ownerUserId: string; window: unknown
  authorize: () => Promise<boolean>
}) => {
  const window = validatePersonalSmsWindow(input.window)
  if (!await input.authorize()) throw new Error('SMS_CALENDAR_AUTHORITY_UNAVAILABLE')
  const credential = await loadUserGoogleCommsCredential(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, userId: input.ownerUserId,
    requiredScopes: getGoogleCapability('calendar.freebusy').scopes, capabilityId: 'calendar.freebusy',
    encryptionSecret: resolveWorkerAtRestKeyRing() })
  const blocks = await queryFreeBusy(calendarFetch, credential.credential.accessToken,
    { timeMin: window.start, timeMax: window.end, emails: [credential.externalUserId] })
  if (!await input.authorize()) throw new Error('SMS_CALENDAR_AUTHORITY_UNAVAILABLE')
  return { ...window, busy: blocks.flatMap(({ start, end }) => {
    const lower = Math.max(Date.parse(start), Date.parse(window.start))
    const upper = Math.min(Date.parse(end), Date.parse(window.end))
    return lower < upper ? [{ start: new Date(lower).toISOString(), end: new Date(upper).toISOString() }] : []
  }) }
}
