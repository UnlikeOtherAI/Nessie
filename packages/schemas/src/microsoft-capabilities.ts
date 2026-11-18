import { z } from 'zod'

/**
 * The Microsoft 365 capability catalog: the sibling of
 * `google-capabilities.ts`, with the same rules, and the only place a Graph
 * delegated permission is named. A capability is a product concept; a scope is
 * Microsoft Graph's. The API builds the authorize URL from it, the worker, the
 * team calendar read and Check access check a connection against it, and the
 * admin draws its permission picker from it. Never derive a capability from a
 * raw scope string at a call site, and never hardcode a Graph scope anywhere
 * else.
 *
 * The calendar ids are the Google catalog's own (`calendar.read`,
 * `calendar.write`), because they name the same thing a person allows; mail is
 * `mail.read`, since the Google id names Gmail.
 *
 * See docs/standards/microsoft-365.md (the whole catalog, admin consent, the
 * Entra registration) and docs/standards/microsoft-calendar.md (the calendar).
 */

export const MicrosoftCapabilityIdSchema = z.enum([
  'mail.read',
  'calendar.read',
  'calendar.write',
  'teams.teams.read',
  'teams.channels.read',
  'teams.channels.send',
  'teams.chats.read',
  'teams.chats.send',
  'teams.meetings.create',
  'onedrive.read',
  'sharepoint.read',
  'excel.write',
])
export type MicrosoftCapabilityId = z.infer<typeof MicrosoftCapabilityIdSchema>

/** The Microsoft 365 product a capability belongs to, as Apps lists it. */
export type MicrosoftProduct =
  | 'outlook-mail'
  | 'outlook-calendar'
  | 'microsoft-teams'
  | 'onedrive'
  | 'sharepoint'
  | 'microsoft-excel'

export type MicrosoftCapability = {
  id: MicrosoftCapabilityId
  product: MicrosoftProduct
  /** Every Graph scope that must be granted for the capability to be usable. */
  scopes: readonly string[]
  label: string
  /** One plain sentence, shown on the consent step. */
  explains: string
  risk: 'read' | 'write' | 'send'
  /**
   * Microsoft marks the delegated permission "admin consent required": a
   * person who is not a tenant administrator cannot grant it, and Microsoft
   * stops the sign-in until an administrator approves Nessie for the
   * organisation. A tenant's own consent policy can require approval for the
   * others too; this flag records Microsoft's default, not that policy.
   */
  adminConsent: boolean
  /** Graph answers this only for a work or school account, never a personal one. */
  workOrSchoolOnly: boolean
}

/**
 * Asked for on every connect. `User.Read` is what lets Graph `/me` prove the
 * account, so a calendar-only connection can still identify itself, and
 * `offline_access` is what returns a refresh token.
 */
export const MICROSOFT_IDENTITY_SCOPES: readonly string[] = [
  'User.Read',
  'openid',
  'profile',
  'email',
  'offline_access',
]

export const MICROSOFT_CAPABILITIES: readonly MicrosoftCapability[] = [
  {
    id: 'mail.read',
    product: 'outlook-mail',
    scopes: ['Mail.Read'],
    label: 'Read your email',
    explains: 'Import and read the messages in the folders you choose.',
    risk: 'read',
    adminConsent: false,
    workOrSchoolOnly: false,
  },
  {
    id: 'calendar.read',
    product: 'outlook-calendar',
    // Calendars.Read rather than ReadBasic: ReadBasic leaves out the details
    // (body, attendees) that the calendar tools read for the person.
    scopes: ['Calendars.Read'],
    label: 'Read your calendar',
    explains: 'List your calendars and read event details.',
    risk: 'read',
    adminConsent: false,
    workOrSchoolOnly: false,
  },
  {
    id: 'calendar.write',
    product: 'outlook-calendar',
    scopes: ['Calendars.ReadWrite'],
    label: 'Manage calendar events',
    explains:
      'Create, update and cancel events, and answer invitations. This also '
      + 'grants reading event details.',
    risk: 'write',
    adminConsent: false,
    workOrSchoolOnly: false,
  },
  {
    id: 'teams.teams.read',
    product: 'microsoft-teams',
    // Both are needed to name a channel: the teams you are in, then theirs.
    scopes: ['Team.ReadBasic.All', 'Channel.ReadBasic.All'],
    label: 'See your teams and channels',
    explains: 'List the Teams teams you belong to and their channels. Not their messages.',
    risk: 'read',
    adminConsent: false,
    workOrSchoolOnly: true,
  },
  {
    id: 'teams.channels.read',
    product: 'microsoft-teams',
    scopes: ['ChannelMessage.Read.All'],
    label: 'Read channel messages',
    explains: 'Read recent messages in the Teams channels you belong to.',
    risk: 'read',
    adminConsent: true,
    workOrSchoolOnly: true,
  },
  {
    id: 'teams.channels.send',
    product: 'microsoft-teams',
    scopes: ['ChannelMessage.Send'],
    label: 'Post in channels',
    explains: 'Post a message as you in a Teams channel. Nessie asks you before each one.',
    risk: 'send',
    adminConsent: false,
    workOrSchoolOnly: true,
  },
  {
    id: 'teams.chats.read',
    product: 'microsoft-teams',
    scopes: ['Chat.Read'],
    label: 'Read your chats',
    explains: 'List your Teams chats and read their recent messages.',
    risk: 'read',
    adminConsent: false,
    workOrSchoolOnly: true,
  },
  {
    id: 'teams.chats.send',
    product: 'microsoft-teams',
    scopes: ['ChatMessage.Send'],
    label: 'Send chat messages',
    explains: 'Send a message as you in a Teams chat. Nessie asks you before each one.',
    risk: 'send',
    adminConsent: false,
    workOrSchoolOnly: true,
  },
  {
    id: 'teams.meetings.create',
    product: 'microsoft-teams',
    scopes: ['OnlineMeetings.ReadWrite'],
    label: 'Create Teams meeting links',
    explains: 'Create a Teams meeting so a call can be started for you.',
    risk: 'write',
    adminConsent: false,
    workOrSchoolOnly: true,
  },
  {
    id: 'onedrive.read',
    product: 'onedrive',
    // Files.Read reaches only the person's own OneDrive, not files shared with
    // them, which would need Files.Read.All.
    scopes: ['Files.Read'],
    label: 'Read your OneDrive files',
    explains: 'Search, list and read the files in your OneDrive, Excel workbooks included.',
    risk: 'read',
    adminConsent: false,
    workOrSchoolOnly: false,
  },
  {
    id: 'sharepoint.read',
    product: 'sharepoint',
    scopes: ['Sites.Read.All'],
    label: 'Read SharePoint sites',
    explains: 'Find the SharePoint sites you can open, list their document libraries and read their files.',
    risk: 'read',
    adminConsent: false,
    workOrSchoolOnly: true,
  },
  {
    id: 'excel.write',
    product: 'microsoft-excel',
    // Graph has no workbook-only write scope: Files.ReadWrite is the narrowest
    // that lets a range be written, and it reaches every file in the person's
    // OneDrive. Nessie writes only workbook cells, each after an approval.
    scopes: ['Files.ReadWrite'],
    label: 'Change your Excel workbooks',
    explains: 'Add rows and update cells in workbooks in your OneDrive. Microsoft grants changing any '
      + 'of your OneDrive files with this; Nessie only writes cells and asks you before each change.',
    risk: 'write',
    adminConsent: false,
    workOrSchoolOnly: true,
  },
]

// Looked up when asked, never at module load: the admin entry loads this module
// through the schemas index, and a table built at load keeps the whole catalog there.
export const getMicrosoftCapability = (id: MicrosoftCapabilityId): MicrosoftCapability => {
  const capability = MICROSOFT_CAPABILITIES.find((entry) => entry.id === id)
  if (!capability) {
    // Unreachable while the enum and the table agree; a loud throw beats a
    // silent undefined that would widen or narrow a scope request.
    throw new Error(`[microsoft-capabilities] unknown capability ${id}`)
  }
  return capability
}

/** What an unchanged client asks for: mail import, as before the catalog. */
export const DEFAULT_MICROSOFT_CAPABILITIES: readonly MicrosoftCapabilityId[] = ['mail.read']

/** What a first connection's picker selects: everything a person may grant themselves. */
export const selfGrantableMicrosoftCapabilities = (): MicrosoftCapabilityId[] =>
  MICROSOFT_CAPABILITIES.filter((capability) => !capability.adminConsent).map((capability) => capability.id)

/** Every scope for a capability set, de-duplicated, plus identity scopes. */
export const microsoftScopesForCapabilities = (
  ids: readonly MicrosoftCapabilityId[],
): string[] => {
  const scopes = new Set<string>(MICROSOFT_IDENTITY_SCOPES)
  for (const id of ids) {
    for (const scope of getMicrosoftCapability(id).scopes) scopes.add(scope)
  }
  return [...scopes]
}

const GRAPH_RESOURCE_PREFIX = 'https://graph.microsoft.com/'

/**
 * A granted Graph scope in the one form this catalog compares. Microsoft's
 * token endpoint may answer a scope bare (`Calendars.Read`) or qualified by its
 * resource (`https://graph.microsoft.com/Calendars.Read`), and Graph scope
 * names are case-insensitive. Anything qualified by another resource is not a
 * Graph scope and never matches.
 */
export const normalizeMicrosoftScope = (scope: string): string | null => {
  const trimmed = scope.trim()
  if (trimmed.length === 0) return null
  const lower = trimmed.toLowerCase()
  if (lower.startsWith(GRAPH_RESOURCE_PREFIX)) return lower.slice(GRAPH_RESOURCE_PREFIX.length)
  if (lower.includes('://') || lower.includes('/')) return null
  return lower
}

/**
 * Whether every scope a capability needs is in `grantedScopes`: all-of, read
 * from what Microsoft returned, never from what was asked for. A write scope
 * satisfies its read capability only because the catalog says so, through
 * `calendar.write` naming `Calendars.ReadWrite`, which Microsoft documents as
 * a superset; that is the one widening allowed, and it is explicit below.
 */
export const microsoftCapabilityIsGranted = (
  id: MicrosoftCapabilityId,
  grantedScopes: readonly string[],
): boolean => {
  const granted = new Set(
    grantedScopes.map(normalizeMicrosoftScope).filter((scope): scope is string => scope !== null),
  )
  const needs = (scope: string) => granted.has(scope.toLowerCase())
  if (getMicrosoftCapability(id).scopes.every(needs)) return true
  // Microsoft documents Calendars.ReadWrite and Mail.ReadWrite as including
  // their read permission, so a person who allowed more is not asked again.
  if (id === 'calendar.read') return needs('Calendars.ReadWrite')
  if (id === 'mail.read') return needs('Mail.ReadWrite')
  return false
}

/**
 * The capabilities a Microsoft connection can exercise: granted at Microsoft
 * and not switched off on this connection. Microsoft cannot hand back one
 * permission of a grant, so a local block is enforced here and at the
 * credential chokepoint, never at Microsoft.
 */
export const usableMicrosoftCapabilities = (
  grantedScopes: readonly string[],
  disabledCapabilities: readonly string[] = [],
): MicrosoftCapabilityId[] => {
  const blocked = new Set(disabledCapabilities)
  return MICROSOFT_CAPABILITIES
    .filter((capability) => !blocked.has(capability.id)
      && microsoftCapabilityIsGranted(capability.id, grantedScopes))
    .map((capability) => capability.id)
}

/** Parse a caller-supplied capability list, rejecting anything unknown. */
export const MicrosoftCapabilityListSchema = z
  .array(MicrosoftCapabilityIdSchema)
  .min(1)
  // The enum names every catalog entry once; counting it keeps the catalog itself out of module load.
  .max(MicrosoftCapabilityIdSchema.options.length)
