import { z } from 'zod'

/**
 * The Google capability ids and what depends only on them: the enum, the
 * default and registration sets, the operator's approved set and the request
 * schemas. The labelled catalog, its scopes and the functions that read them
 * are `@nessie/schemas/google-capabilities`, imported where they are used, so
 * the admin's entry, which reads this package's index, does not carry them
 * (docs/standards/build-and-release.md → "Hosted admin delivery and the bundle
 * budget").
 */

export const GoogleCapabilityIdSchema = z.enum([
  'gmail.read',
  'gmail.compose',
  'gmail.send',
  'gmail.modify',
  'calendar.read',
  'calendar.freebusy',
  'calendar.write',
  'meet.create',
  'contacts.read',
  'drive.read',
  'docs.read',
  'docs.write',
  'sheets.read',
  'sheets.write',
  'slides.read',
])
export type GoogleCapabilityId = z.infer<typeof GoogleCapabilityIdSchema>

/**
 * Google's own verification tiers. `restricted` scopes require a CASA security
 * assessment for a public OAuth client; the internal-use exception applies only
 * when every user belongs to the same Team/Cloud Identity organization,
 * the Cloud project is owned by that organization, AND the consent screen is
 * Internal — not merely because the deployment is self-hosted.
 */
export type GoogleScopeTier = 'basic' | 'sensitive' | 'restricted'

export type GoogleCapability = {
  id: GoogleCapabilityId
  /** Every scope that must be granted for the capability to be usable. */
  scopes: readonly string[]
  label: string
  /** One plain sentence, shown verbatim on the consent and scope-request cards. */
  explains: string
  risk: 'read' | 'write' | 'send'
  tier: GoogleScopeTier
}

/**
 * The default set when a caller names none — today's behaviour before the
 * catalog existed, so an unchanged client connects byte-identically.
 */
export const DEFAULT_GOOGLE_CAPABILITIES: readonly GoogleCapabilityId[] = [
  'gmail.read',
  'meet.create',
]

/**
 * The capabilities a Google sign-in client was verified for before Drive,
 * Docs, Sheets and Slides existed: what an installation offers when its
 * operator has not said otherwise (`NESSIE_GOOGLE_APPROVED_CAPABILITIES`).
 * Requesting a scope the client's consent screen does not list shows every
 * person Google's unverified-app warning, Gmail-only people included, so a new
 * capability stays off until an operator lists it.
 */
export const GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES: readonly GoogleCapabilityId[] = [
  'gmail.read',
  'gmail.compose',
  'gmail.send',
  'gmail.modify',
  'calendar.read',
  'calendar.freebusy',
  'calendar.write',
  'meet.create',
  'contacts.read',
]

/**
 * The approved set from the operator's list, or the registration default when
 * there is none. An id the catalog does not know is a misconfiguration and
 * stops the process rather than silently approving less (or more).
 */
export const approvedGoogleCapabilitiesFrom = (
  configured: readonly string[] | undefined,
): ReadonlySet<GoogleCapabilityId> => {
  if (!configured) return new Set(GOOGLE_REGISTRATION_DEFAULT_CAPABILITIES)
  return new Set(configured.map((id) => {
    const parsed = GoogleCapabilityIdSchema.safeParse(id)
    if (!parsed.success) {
      throw new Error(`[google-capabilities] NESSIE_GOOGLE_APPROVED_CAPABILITIES names unknown capability "${id}"`)
    }
    return parsed.data
  }))
}

/** Parse a caller-supplied capability list, rejecting anything unknown. */
export const GoogleCapabilityListSchema = z
  .array(GoogleCapabilityIdSchema)
  .min(1)
  // The enum names every catalog entry once (pinned by the catalog's tests).
  .max(GoogleCapabilityIdSchema.options.length)

/**
 * What the in-chat `google_scope_request` card asks of the person: `connect`
 * when they have no usable Google connection yet, so there is no account to
 * grant a permission on, and `grant` when their account lacks the capability.
 * The worker writes it from the typed credential failure; a card written
 * before the field existed reads as `grant`.
 */
export const GoogleScopeRequestRemedySchema = z.enum(['connect', 'grant'])
export type GoogleScopeRequestRemedy = z.infer<typeof GoogleScopeRequestRemedySchema>
