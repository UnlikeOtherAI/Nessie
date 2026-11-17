import { z } from 'zod'

/**
 * The Microsoft capability catalog: the sibling of
 * `google-capabilities.ts`, with the same rules. A capability is a product
 * concept; a scope is Microsoft Graph's. The API builds the authorize URL from
 * it, the worker and the team calendar read check a connection against it, and
 * the admin renders its copy. Never derive a capability from a raw scope string
 * at a call site, and never hardcode a Graph scope anywhere else.
 *
 * The calendar ids are the Google catalog's own (`calendar.read`,
 * `calendar.write`), because they name the same thing a person allows; mail is
 * `mail.read`, since the Google id names Gmail.
 *
 * See docs/standards/microsoft-calendar.md.
 */

export const MicrosoftCapabilityIdSchema = z.enum([
  'mail.read',
  'calendar.read',
  'calendar.write',
])
export type MicrosoftCapabilityId = z.infer<typeof MicrosoftCapabilityIdSchema>

export type MicrosoftCapability = {
  id: MicrosoftCapabilityId
  /** Every Graph scope that must be granted for the capability to be usable. */
  scopes: readonly string[]
  label: string
  /** One plain sentence, shown on the consent step. */
  explains: string
  risk: 'read' | 'write'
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
    scopes: ['Mail.Read'],
    label: 'Read your email',
    explains: 'Import and read the messages in the folders you choose.',
    risk: 'read',
  },
  {
    id: 'calendar.read',
    // Calendars.Read rather than ReadBasic: ReadBasic leaves out the details
    // (body, attendees) that the calendar tools read for the person.
    scopes: ['Calendars.Read'],
    label: 'Read your calendar',
    explains: 'List your calendars and read event details.',
    risk: 'read',
  },
  {
    id: 'calendar.write',
    scopes: ['Calendars.ReadWrite'],
    label: 'Manage calendar events',
    explains:
      'Create, update and cancel events, and answer invitations. This also '
      + 'grants reading event details.',
    risk: 'write',
  },
]

const BY_ID = new Map<MicrosoftCapabilityId, MicrosoftCapability>(
  MICROSOFT_CAPABILITIES.map((capability) => [capability.id, capability]),
)

export const getMicrosoftCapability = (id: MicrosoftCapabilityId): MicrosoftCapability => {
  const capability = BY_ID.get(id)
  if (!capability) {
    // Unreachable while the enum and the table agree; a loud throw beats a
    // silent undefined that would widen or narrow a scope request.
    throw new Error(`[microsoft-capabilities] unknown capability ${id}`)
  }
  return capability
}

/** What an unchanged client asks for: mail import, as before the catalog. */
export const DEFAULT_MICROSOFT_CAPABILITIES: readonly MicrosoftCapabilityId[] = ['mail.read']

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

/** The capabilities a Microsoft connection can exercise. */
export const usableMicrosoftCapabilities = (
  grantedScopes: readonly string[],
): MicrosoftCapabilityId[] =>
  MICROSOFT_CAPABILITIES
    .filter((capability) => microsoftCapabilityIsGranted(capability.id, grantedScopes))
    .map((capability) => capability.id)

/** Parse a caller-supplied capability list, rejecting anything unknown. */
export const MicrosoftCapabilityListSchema = z
  .array(MicrosoftCapabilityIdSchema)
  .min(1)
  .max(MICROSOFT_CAPABILITIES.length)
