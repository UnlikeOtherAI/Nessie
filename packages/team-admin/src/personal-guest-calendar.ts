import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { getGoogleCapability } from '@nessie/schemas/google-capabilities'
import { loadUserGoogleCommsCredential } from './comms-account-selection.js'
import { queryFreeBusy } from '@nessie/comms-google'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { calendarFetch } from './google-calendar-transport.js'

export const PersonalGuestWindow = z.object({ start: z.string().datetime({ offset: true }),
  end: z.string().datetime({ offset: true }) }).strict()
export const PersonalGuestBooking = PersonalGuestWindow.extend({ title: z.string().trim().min(1).max(200) })
export type PersonalGuestBookingInput = z.infer<typeof PersonalGuestBooking>

/** A bounded future window is structural validation, never intent interpretation. */
export const validatePersonalGuestWindow = (input: unknown, now = Date.now()) => {
  const value = PersonalGuestWindow.parse(input)
  const start = Date.parse(value.start)
  const end = Date.parse(value.end)
  if (start < now - 60_000 || end <= start || end - start > 7 * 24 * 60 * 60_000
    || end > now + 31 * 24 * 60 * 60_000) throw new Error('GUEST_CALENDAR_WINDOW_UNAVAILABLE')
  return value
}

/** Only busy times leave this service. No event reader, attendee lookup or arbitrary calendar selector exists. */
export const personalGuestAvailability = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; ownerUserId: string; window: unknown
  authorize: () => Promise<boolean>
}) => {
  const window = validatePersonalGuestWindow(input.window)
  if (!await input.authorize()) throw new Error('GUEST_CALENDAR_AUTHORITY_UNAVAILABLE')
  const config = loadConfig()
  const credential = await loadUserGoogleCommsCredential(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, userId: input.ownerUserId,
    requiredScopes: getGoogleCapability('calendar.freebusy').scopes, capabilityId: 'calendar.freebusy',
    encryptionSecret: resolveEncryptionKeyRing(config, config.auth.secret) })
  const blocks = await queryFreeBusy(calendarFetch, credential.credential.accessToken,
    { timeMin: window.start, timeMax: window.end, emails: [credential.externalUserId] })
  if (!await input.authorize()) throw new Error('GUEST_CALENDAR_AUTHORITY_UNAVAILABLE')
  return { ...window, busy: blocks.flatMap(({ start, end }) => {
    const lower = Math.max(Date.parse(start), Date.parse(window.start))
    const upper = Math.min(Date.parse(end), Date.parse(window.end))
    return lower < upper ? [{ start: new Date(lower).toISOString(), end: new Date(upper).toISOString() }] : []
  }) }
}
