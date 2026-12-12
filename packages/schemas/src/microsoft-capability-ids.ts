import { z } from 'zod'

/**
 * The Microsoft 365 capability ids and what depends only on them: the enum,
 * the product and capability types, the default set and the request schema.
 * The labelled catalog, its Graph scopes and the functions that read them are
 * `@nessie/schemas/microsoft-capabilities`, imported where they are used, so
 * the admin's entry, which reads this package's index, does not carry them
 * (docs/standards/build-and-release.md → "Hosted admin delivery and the bundle
 * budget").
 */

export const MicrosoftCapabilityIdSchema = z.enum([
  'mail.read',
  'mail.write',
  'mail.send',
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

/** What an unchanged client asks for: mail import, as before the catalog. */
export const DEFAULT_MICROSOFT_CAPABILITIES: readonly MicrosoftCapabilityId[] = ['mail.read']

/** Parse a caller-supplied capability list, rejecting anything unknown. */
export const MicrosoftCapabilityListSchema = z
  .array(MicrosoftCapabilityIdSchema)
  .min(1)
  // The enum names every catalog entry once (pinned by the catalog's tests).
  .max(MicrosoftCapabilityIdSchema.options.length)
