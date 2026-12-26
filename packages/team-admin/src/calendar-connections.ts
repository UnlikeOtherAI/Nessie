import type { Prisma, PrismaClient } from '@prisma/client'
import { GoogleCapabilityIdSchema, type GuestReply } from '@nessie/schemas'
import { capabilityIsGranted, getGoogleCapability } from '@nessie/schemas/google-capabilities'
import { microsoftCapabilityIsGranted } from '@nessie/schemas/microsoft-capabilities'
import type { ConnectorConnectionContext, CommunicationsConnector } from '@nessie/comms-connect'
import { listEventsInRange, type CalendarEvent } from '@nessie/comms-google'
import { listMicrosoftEvents } from '@nessie/comms-microsoft'

import {
  CommsCredentialCoordinatorError,
  loadCommsSyncCredential,
  markCommsConnectionNeedsReauthorization,
} from './comms-credential-coordinator.js'
import { loadUserGoogleCommsCredential, selectUserGoogleConnection } from './comms-account-selection.js'
import { classifyCalendarFailure, recordCommsConnectionHealth } from './connection-health.js'

/**
 * A person's connected calendar, whichever provider holds it. Google and
 * Microsoft each keep their scopes in their own catalog; this is the one place
 * that asks either catalog the same question, so the calendar tools and the
 * team calendar read cannot disagree about which account is a calendar.
 * See docs/standards/microsoft-calendar.md.
 */

export type CalendarProvider = 'google' | 'microsoft'
export type CalendarCapabilityId = 'calendar.read' | 'calendar.freebusy' | 'calendar.write'

export const CALENDAR_PROVIDERS: readonly CalendarProvider[] = ['google', 'microsoft']

type CalendarConnectionRow = {
  provider: string
  grantedScopes: Prisma.JsonValue
  disabledCapabilities?: Prisma.JsonValue
}

const strings = (value: Prisma.JsonValue | undefined): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

/**
 * Whether one connection row can exercise a calendar capability: granted at the
 * provider, all of its scopes, and not switched off here — each provider's
 * local block names its own catalog's id. Microsoft has no free/busy scope of
 * its own; it reads availability from the events, so `calendar.read` decides.
 */
export const calendarCapabilityUsable = (
  row: CalendarConnectionRow,
  capability: CalendarCapabilityId,
): boolean => {
  const scopes = strings(row.grantedScopes)
  const blocked = strings(row.disabledCapabilities)
  if (row.provider === 'google') {
    const googleBlocked = blocked.filter((id) => GoogleCapabilityIdSchema.safeParse(id).success)
    return capabilityIsGranted(capability, scopes) && !googleBlocked.includes(capability)
  }
  if (row.provider === 'microsoft') {
    const microsoft = capability === 'calendar.write' ? 'calendar.write' : 'calendar.read'
    return microsoftCapabilityIsGranted(microsoft, scopes) && !blocked.includes(microsoft)
  }
  return false
}

export type SelectUserCalendarConnectionInput = {
  organizationId: string
  teamId: string
  userId: string
  capabilityId: CalendarCapabilityId
}

/**
 * The one account a calendar call for this person uses. Google keeps its own
 * selection and refusals (`selectUserGoogleConnection`); a usable Microsoft
 * calendar is added beside it. Two usable calendars of any providers are
 * AMBIGUOUS_ACCOUNT, never a guess, as two Google accounts already were.
 */
export const selectUserCalendarConnection = async (
  prisma: PrismaClient,
  input: SelectUserCalendarConnectionInput,
): Promise<{ id: string; provider: CalendarProvider }> => {
  const microsoft = await prisma.commsConnection.findMany({
    where: {
      organizationId: input.organizationId, teamId: input.teamId, ownerUserId: input.userId,
      provider: 'microsoft', status: { not: 'disconnected' },
    },
    orderBy: { updatedAt: 'desc' },
    select: { id: true, status: true, provider: true, grantedScopes: true, disabledCapabilities: true },
  })
  const capable = microsoft.filter((row) => calendarCapabilityUsable(row, input.capabilityId))
  const usable = capable.filter((row) => row.status === 'active')

  let google: { id: string } | null = null
  let googleError: CommsCredentialCoordinatorError | null = null
  try {
    google = await selectUserGoogleConnection(prisma, {
      ...input, requiredScopes: getGoogleCapability(input.capabilityId).scopes,
    })
  } catch (error) {
    if (!(error instanceof CommsCredentialCoordinatorError)) throw error
    googleError = error
  }

  const count = usable.length + (google ? 1 : 0)
  if (count > 1 || googleError?.code === 'AMBIGUOUS_ACCOUNT') {
    throw new CommsCredentialCoordinatorError('AMBIGUOUS_ACCOUNT')
  }
  if (google) return { id: google.id, provider: 'google' }
  if (usable[0]) return { id: usable[0].id, provider: 'microsoft' }
  // Nothing usable. A Microsoft calendar that needs signing in again, or a
  // Microsoft account connected without the calendar, names the real remedy;
  // otherwise Google's own refusal stands. Google cannot serve the person when
  // they have no Google calendar or when this installation's Google sign-in is
  // not approved for the permission (docs/standards/google-workspace.md →
  // "Approved capabilities"); either way the Microsoft remedy is theirs.
  const googleCannotServe = googleError?.code === 'CONNECTION_NOT_FOUND'
    || googleError?.code === 'CAPABILITY_NOT_APPROVED'
  if (capable[0]) throw new MicrosoftCalendarConnectionError('NEEDS_REAUTHORIZATION', capable[0].id)
  // Granted at Microsoft but switched off on the account page: the remedy is
  // that switch, never a new consent Microsoft would answer with the same grant.
  const blockedHere = microsoft.find((row) =>
    calendarCapabilityUsable({ ...row, disabledCapabilities: [] }, input.capabilityId))
  if (blockedHere && googleCannotServe) {
    throw new MicrosoftCalendarConnectionError('CAPABILITY_BLOCKED', blockedHere.id)
  }
  if (microsoft[0] && googleCannotServe) {
    throw new MicrosoftCalendarConnectionError('SCOPE_MISSING', microsoft[0].id)
  }
  throw googleError ?? new CommsCredentialCoordinatorError('CONNECTION_NOT_FOUND')
}

/**
 * A refusal about the person's Microsoft calendar, so the words name the right
 * account: `SCOPE_MISSING` is a Microsoft account connected without its
 * calendar (allowed from the person's settings), `CAPABILITY_BLOCKED` one whose
 * calendar the person switched off on its account page, `NEEDS_REAUTHORIZATION`
 * one that must be signed in again.
 */
export class MicrosoftCalendarConnectionError extends CommsCredentialCoordinatorError {
  constructor(
    code: 'SCOPE_MISSING' | 'CAPABILITY_BLOCKED' | 'NEEDS_REAUTHORIZATION',
    readonly connectionId: string,
  ) {
    super(code)
    this.name = 'MicrosoftCalendarConnectionError'
  }
}

/**
 * The person's own calendar accounts in this team, as the Calendars list names
 * them: which account, and whether its calendar can be read, needs the
 * calendar allowed, or needs signing in again. No provider is asked.
 */
export const listUserCalendarAccounts = async (
  prisma: Pick<PrismaClient, 'commsConnection'>,
  input: { organizationId: string; teamId: string; userId: string },
): Promise<{ id: string; provider: CalendarProvider; account: string
  state: 'connected' | 'needs_permission' | 'needs_reauthorization' }[]> => {
  const rows = await prisma.commsConnection.findMany({
    where: {
      organizationId: input.organizationId, teamId: input.teamId, ownerUserId: input.userId,
      provider: { in: [...CALENDAR_PROVIDERS] }, status: { not: 'disconnected' },
    },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true, provider: true, status: true, externalUserId: true, grantedScopes: true, disabledCapabilities: true,
    },
  })
  return rows.map((row) => ({
    id: row.id,
    provider: row.provider as CalendarProvider,
    account: row.externalUserId,
    state: row.status === 'needs_reauthorization' ? 'needs_reauthorization'
      : calendarCapabilityUsable(row, 'calendar.read') ? 'connected' : 'needs_permission',
  }))
}

export type CalendarCredential = ConnectorConnectionContext & { provider: CalendarProvider }

/** Select, then open only that account's credential, refreshing it through the one coordinator. */
export const loadUserCalendarCredential = async (
  prisma: PrismaClient,
  input: SelectUserCalendarConnectionInput & {
    encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput
    connector?: CommunicationsConnector
    now?: Date
  },
): Promise<CalendarCredential> => {
  const selected = await selectUserCalendarConnection(prisma, input)
  if (selected.provider === 'google') {
    const context = await loadUserGoogleCommsCredential(prisma, {
      ...input,
      connectionId: selected.id,
      requiredScopes: getGoogleCapability(input.capabilityId).scopes,
      capabilityId: input.capabilityId,
    })
    return { ...context, provider: 'google' }
  }
  try {
    const context = await loadCommsSyncCredential(prisma, {
      connectionId: selected.id, encryptionSecret: input.encryptionSecret,
    })
    return { ...context, provider: 'microsoft' }
  } catch (error) {
    if (error instanceof CommsCredentialCoordinatorError && error.code === 'NEEDS_REAUTHORIZATION') {
      throw new MicrosoftCalendarConnectionError('NEEDS_REAUTHORIZATION', selected.id)
    }
    throw error
  }
}

/**
 * One event of a person's calendar, provider-neutral, with its owner's
 * markings: free, private, away (out of office), declined, and who it is
 * with, by address, the account's own left out. `meetingKey` is the same on
 * every guest's copy of one meeting (the provider's `iCalUID` and the start,
 * so each occurrence of a repeating meeting is its own); it never leaves the
 * server.
 */
export type ConnectedCalendarEvent = Pick<CalendarEvent, 'id' | 'title' | 'start' | 'end' | 'allDay' | 'location' | 'status'>
  & {
    free: boolean; private: boolean; away: boolean; declined: boolean
    guests: string[]
    /** What each guest answered, in the order of `guests`. */
    guestReplies: GuestReply[]
    /** It has a video link, or its place is a link. */
    online: boolean
    meetingKey?: string
  }

/** Each provider's word for a reply, as the one the page uses. Anything else is no answer yet. */
const replyOf = (status: string): GuestReply => {
  switch (status) {
    case 'accepted': case 'organizer': return 'accepted'
    case 'declined': return 'declined'
    case 'tentative': case 'tentativelyAccepted': return 'tentative'
    default: return 'pending'
  }
}

/** Held online: a video link on the event, or a place that is a link. */
export const isOnlineEvent = (event: { meetingUri?: string; location?: string | null }): boolean =>
  Boolean(event.meetingUri) || /^https?:\/\//iu.test(event.location?.trim() ?? '')

const meetingKeyOf = (event: { uid?: string; start: string; allDay: boolean }): { meetingKey?: string } => {
  if (!event.uid || !event.start) return {}
  const start = event.allDay ? event.start.slice(0, 10) : new Date(event.start).toISOString()
  return { meetingKey: `${event.uid}\n${start}` }
}

/** One occurrence of one meeting, as an invitation names it: its calendar UID and when it starts. */
export type MeetingOccurrence = { uid: string; startsAt: string }

/** Whether an event is this calendar's copy of that occurrence. */
export const isCopyOf = (
  event: Pick<ConnectedCalendarEvent, 'meetingKey' | 'allDay'>,
  occurrence: MeetingOccurrence,
): boolean => event.meetingKey !== undefined && event.meetingKey === meetingKeyOf({
  uid: occurrence.uid, start: occurrence.startsAt, allDay: event.allDay,
}).meetingKey

/** The other people on an event and what each answered: each address once, never the account reading it. */
const guestsOf = (
  attendees: readonly { email: string; responseStatus: string }[], account: string | undefined,
): Pick<ConnectedCalendarEvent, 'guests' | 'guestReplies'> => {
  const own = account?.toLowerCase()
  const seen = new Set<string>()
  const others = attendees.filter(({ email }) => {
    const key = email.toLowerCase()
    if (!email || key === own || seen.has(key)) return false
    seen.add(key)
    return true
  })
  return {
    guests: others.map(({ email }) => email),
    guestReplies: others.map((guest) => replyOf(guest.responseStatus)),
  }
}

/** One transport serves both providers, so it takes the wider request body, Microsoft's. */
type CalendarFetch = Parameters<typeof listMicrosoftEvents>[0]

/**
 * A range of one connection's primary calendar, read page by page: up to 2,000
 * events from Google and 1,000 from Microsoft, enough for the six weeks a
 * month is drawn in. Either refuses rather than returning a cut-short range.
 */
export const readConnectionCalendarRange = async (
  fetchImpl: CalendarFetch,
  credential: Pick<CalendarCredential, 'provider' | 'credential'> & { externalUserId?: string },
  range: { timeMin: string; timeMax: string },
): Promise<ConnectedCalendarEvent[]> => {
  const token = credential.credential.accessToken
  if (credential.provider === 'microsoft') {
    return (await listMicrosoftEvents(fetchImpl, token, range)).map((event) => ({
      id: event.id, title: event.title, start: event.start, end: event.end, allDay: event.allDay,
      ...(event.location ? { location: event.location } : {}), status: event.status,
      free: event.free, private: event.private, away: event.away, declined: event.declined,
      ...guestsOf(event.attendees, credential.externalUserId), online: isOnlineEvent(event), ...meetingKeyOf(event),
    }))
  }
  const events = await listEventsInRange(fetchImpl, token, range)
  if (!events) throw new CalendarRangeTooLargeError()
  // A working-location marker says where its owner works that day; it is not an event.
  return events.filter((event) => !event.workingLocation).map((event) => ({
    id: event.id, title: event.title, start: event.start, end: event.end, allDay: event.allDay,
    ...(event.location ? { location: event.location } : {}), status: event.status,
    free: event.free === true, private: event.private === true, away: event.away === true,
    declined: event.declined === true,
    ...guestsOf(event.attendees, credential.externalUserId), online: isOnlineEvent(event), ...meetingKeyOf(event),
  }))
}

/** More events than one read returns: refused, never shown as a shorter week. */
export class CalendarRangeTooLargeError extends Error {
  constructor() {
    super('[calendar] the range holds more events than one read returns')
    this.name = 'CalendarRangeTooLargeError'
  }
}

/**
 * A calendar call to this account failed: when the failure says the account
 * needs signing in again, or no longer lets Nessie read its calendar, the
 * account's health changes and its owner is told once. Any other failure (a
 * timeout, a rate limit, an outage) changes nothing.
 */
export const noteCalendarFailure = async (
  prisma: PrismaClient,
  connectionId: string,
  error: unknown,
): Promise<void> => {
  const reason = classifyCalendarFailure(error)
  if (reason === 'sign_in_again') await markCommsConnectionNeedsReauthorization(prisma, connectionId)
  else if (reason) await recordCommsConnectionHealth(prisma, { connectionId, reason })
}
