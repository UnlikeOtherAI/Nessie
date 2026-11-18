import { z } from 'zod'

/**
 * The Google capability catalog — the single source of truth for which OAuth
 * scopes Nessie may request, what each one lets an agent do, and how much
 * verification burden it carries. The API builds authorize URLs from it, the
 * worker preflights tool calls against it, and the admin renders its copy.
 *
 * A capability is a *product* concept ("send email as you"); a scope is
 * Google's. The mapping is one-to-many and deliberately explicit: never derive
 * a capability from a raw scope string at a call site, and never hardcode a
 * scope anywhere else.
 *
 * See docs/plans/2026-08-31-google-workspace-email-calendar.md §3.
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
 * Identity scopes are requested on every connect so the account can be
 * identified from the OIDC `id_token` rather than from a Gmail API call — a
 * Calendar-only or send-only connection has no Gmail read scope and must still
 * resolve its own identity.
 */
export const GOOGLE_IDENTITY_SCOPES: readonly string[] = [
  'openid',
  'email',
  'profile',
]

export const GOOGLE_CAPABILITIES: readonly GoogleCapability[] = [
  {
    id: 'gmail.read',
    scopes: ['https://www.googleapis.com/auth/gmail.readonly'],
    label: 'Read your email',
    explains:
      'Search and read your messages, threads, labels and attachments.',
    risk: 'read',
    tier: 'restricted',
  },
  {
    id: 'gmail.compose',
    // Google has no drafts-but-cannot-send scope: gmail.compose grants both.
    // The draft/send separation is enforced by Nessie's structural send gate,
    // never by OAuth, and the consent copy says so rather than implying Google
    // is holding the line.
    scopes: ['https://www.googleapis.com/auth/gmail.compose'],
    label: 'Write drafts and send email as you',
    explains:
      'Create and edit drafts, and send them as you. Google grants drafting '
      + 'and sending together; Nessie still asks before anything is sent.',
    risk: 'send',
    tier: 'restricted',
  },
  {
    id: 'gmail.send',
    // Send-only. Cannot create or send a *draft*: users.drafts.create and
    // users.drafts.send accept gmail.compose or gmail.modify only.
    scopes: ['https://www.googleapis.com/auth/gmail.send'],
    label: 'Send email as you (no draft, no reading)',
    explains:
      'Send a message directly as you. Cannot read your mail and cannot use '
      + 'drafts.',
    risk: 'send',
    tier: 'sensitive',
  },
  {
    id: 'gmail.modify',
    scopes: ['https://www.googleapis.com/auth/gmail.modify'],
    label: 'Organise your email',
    explains: 'Apply labels, archive, and move messages to trash.',
    risk: 'write',
    tier: 'restricted',
  },
  {
    id: 'calendar.read',
    scopes: ['https://www.googleapis.com/auth/calendar.readonly'],
    label: 'Read your calendar',
    explains: 'List your calendars and read event details.',
    risk: 'read',
    tier: 'sensitive',
  },
  {
    id: 'calendar.freebusy',
    // Its own narrow scope: bundling availability under calendar.readonly
    // would hand out event contents to answer "when am I free".
    scopes: ['https://www.googleapis.com/auth/calendar.freebusy'],
    label: 'See when you are free',
    explains:
      'Read only your busy/free blocks — never event titles, guests or notes.',
    risk: 'read',
    tier: 'sensitive',
  },
  {
    id: 'calendar.write',
    scopes: ['https://www.googleapis.com/auth/calendar.events'],
    label: 'Manage calendar events',
    explains:
      'Create, update and cancel events, and invite guests. This also grants '
      + 'reading event details.',
    risk: 'write',
    tier: 'sensitive',
  },
  {
    id: 'meet.create',
    scopes: ['https://www.googleapis.com/auth/meetings.space.created'],
    label: 'Create Google Meet links',
    explains: 'Create a Meet space so a call can be started for you.',
    risk: 'write',
    tier: 'sensitive',
  },
  {
    id: 'contacts.read',
    scopes: [
      'https://www.googleapis.com/auth/contacts.readonly',
      'https://www.googleapis.com/auth/directory.readonly',
    ],
    label: 'Look up your contacts',
    explains:
      'Resolve a name you mention to an email address, from your contacts and '
      + 'your organisation directory.',
    risk: 'read',
    tier: 'sensitive',
  },
  {
    id: 'drive.read',
    // Search, metadata and file content are one restricted grant: Drive has no
    // narrower scope that can search a person's existing files (`drive.file`
    // reaches only files Nessie created or the person picked for it).
    scopes: ['https://www.googleapis.com/auth/drive.readonly'],
    label: 'Find and read your Google Drive files',
    explains:
      'Search your Drive, see file details and read the text of your files. '
      + 'Nothing in Drive is changed.',
    risk: 'read',
    tier: 'restricted',
  },
  {
    id: 'docs.read',
    scopes: ['https://www.googleapis.com/auth/documents.readonly'],
    label: 'Read your Google Docs',
    explains: 'Read the text of a document you name or link to.',
    risk: 'read',
    tier: 'sensitive',
  },
  {
    id: 'docs.write',
    // Google has no create-and-append-only scope: `documents` also reads and
    // edits every document, and the copy says so. Nessie still asks before
    // each write.
    scopes: ['https://www.googleapis.com/auth/documents'],
    label: 'Create and add to your Google Docs',
    explains:
      'Create documents and add text to them. This also grants reading your '
      + 'documents; Nessie asks you before each change.',
    risk: 'write',
    tier: 'sensitive',
  },
  {
    id: 'sheets.read',
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    label: 'Read your Google Sheets',
    explains: 'Read cells and tabs in a spreadsheet you name or link to.',
    risk: 'read',
    tier: 'sensitive',
  },
  {
    id: 'sheets.write',
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
    label: 'Add and change rows in your Google Sheets',
    explains:
      'Add rows to a spreadsheet and replace the values in a range. This also '
      + 'grants reading your spreadsheets; Nessie asks you before each change.',
    risk: 'write',
    tier: 'sensitive',
  },
  {
    id: 'slides.read',
    scopes: ['https://www.googleapis.com/auth/presentations.readonly'],
    label: 'Read your Google Slides',
    explains: 'Read the text and speaker notes of a presentation you name or link to.',
    risk: 'read',
    tier: 'sensitive',
  },
]

// Looked up when asked, never at module load: the admin entry loads this module
// through the schemas index, and a table built at load keeps the whole catalog there.
export const getGoogleCapability = (
  id: GoogleCapabilityId,
): GoogleCapability => {
  const capability = GOOGLE_CAPABILITIES.find((entry) => entry.id === id)
  if (!capability) {
    // Unreachable while the enum and the table agree; a loud throw beats a
    // silent undefined that would widen or narrow a scope request.
    throw new Error(`[google-capabilities] unknown capability ${id}`)
  }
  return capability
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

/** Every scope for a capability set, de-duplicated, plus identity scopes. */
export const scopesForCapabilities = (
  ids: readonly GoogleCapabilityId[],
): string[] => {
  const scopes = new Set<string>(GOOGLE_IDENTITY_SCOPES)
  for (const id of ids) {
    for (const scope of getGoogleCapability(id).scopes) {
      scopes.add(scope)
    }
  }
  return [...scopes]
}

/**
 * Whether every scope a capability needs is present in `grantedScopes`.
 *
 * All-of, never any-of: `contacts.read` needs two scopes and a user may grant
 * one. The caller passes what Google actually returned — never what was asked
 * for — because Google's consent screen lets a person un-tick individual
 * scopes.
 */
export const capabilityIsGranted = (
  id: GoogleCapabilityId,
  grantedScopes: readonly string[],
): boolean => {
  const granted = new Set(grantedScopes)
  return getGoogleCapability(id).scopes.every((scope) => granted.has(scope))
}

/**
 * The capabilities a connection can actually exercise: granted at Google AND
 * not locally blocked. Google cannot partially revoke a grant, so a local block
 * is how a person removes one capability without disconnecting — which means
 * the block has to be enforced on every read of this list, not just in the UI.
 */
export const usableCapabilities = (input: {
  grantedScopes: readonly string[]
  disabledCapabilities: readonly GoogleCapabilityId[]
}): GoogleCapabilityId[] => {
  const blocked = new Set(input.disabledCapabilities)
  return GOOGLE_CAPABILITIES.filter(
    (capability) =>
      !blocked.has(capability.id)
      && capabilityIsGranted(capability.id, input.grantedScopes),
  ).map((capability) => capability.id)
}

/** Parse a caller-supplied capability list, rejecting anything unknown. */
export const GoogleCapabilityListSchema = z
  .array(GoogleCapabilityIdSchema)
  .min(1)
  // The enum names every catalog entry once; counting it keeps the catalog itself out of module load.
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
