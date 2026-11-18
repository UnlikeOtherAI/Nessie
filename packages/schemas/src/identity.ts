import { z } from 'zod'

import {
  ChannelIdSchema,
  OrganizationIdSchema,
  ProjectIdSchema,
  TeamIdSchema,
  ThreadIdSchema,
  UserIdSchema,
} from '@nessie/executor-protocol/ids'
import { OrganizationThemeSchema } from './organization-theme.js'
import { ThemeChoiceSchema } from './custom-theme.js'
import { NonEmptyStringSchema, TimestampSchema } from '@nessie/executor-protocol/schema-primitives'
import { ClientLanguageTagSchema, ClientsTranslationModeSchema } from './comms-translation.js'
import { TeamNavigationPreferencesSchema } from './navigation-preferences.js'
import { TeamInterfaceFieldSchema } from './team-interface.js'
import { SupervisorConcernKindSchema } from './supervision-outcomes.js'

export const AuthProviderResponseTypeSchema = z.enum([
  'oidc',
  'saml',
  'uoa',
  'local-bootstrap',
  'custom',
])
export type AuthProviderResponseType = z.infer<typeof AuthProviderResponseTypeSchema>

const TimeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)

const HttpUrlSchema = z.string().url().refine(
  (value) => {
    const protocol = new URL(value).protocol
    return protocol === 'http:' || protocol === 'https:'
  },
  { message: 'URL must use HTTP or HTTPS' },
)

const isIanaTimeZone = (value: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format()
    return true
  } catch {
    return false
  }
}

export const PushQuietHoursSchema = z.object({
  start: TimeOfDaySchema,
  end: TimeOfDaySchema,
  timezone: z.string().min(1).refine(isIanaTimeZone, {
    message: 'Timezone must be a valid IANA time zone',
  }),
})
export type PushQuietHours = z.infer<typeof PushQuietHoursSchema>

// A structured, foreground destination. This is intentionally not a free-form
// URL: delivery can only suppress a notification for a concrete surface it
// already understands how to target.
export const PushSurfaceSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('channel'),
    channelId: ChannelIdSchema,
    // A channel can host more than one independent conversation. Presence must
    // identify the exact thread so one open conversation never hides a banner
    // or a native push for another.
    threadId: ThreadIdSchema,
    // `null` is the channel's top-level feed; a UUID is one message-level
    // reply conversation within that thread container.
    // Defaulting absent values keeps already-installed clients safe during the
    // server-first rollout: old feed heartbeats mean the main channel feed.
    rootMessageId: z.string().uuid().nullable().default(null),
  }),
  z.object({ kind: z.literal('ops_usage') }),
  z.object({ kind: z.literal('project_board'), projectId: ProjectIdSchema }),
  z.object({ kind: z.literal('knowledge_space'), spaceId: z.string().uuid() }),
  // Automations' Schedules and triggers list: where a trigger-health push opens.
  z.object({ kind: z.literal('triggers') }),
])
export type PushSurface = z.infer<typeof PushSurfaceSchema>

export const UiLanguageSchema = z.enum(['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es'])
export type UiLanguage = z.infer<typeof UiLanguageSchema>

export const UserPreferencesSchema = z.object({
  // Product-only choices, personal to each selected team and shared across devices.
  navigationSections: TeamNavigationPreferencesSchema.optional(),
  language: UiLanguageSchema.optional(),
  /** Languages this operator can personally use with clients. */
  clientsSpokenLanguages: z.array(ClientLanguageTagSchema).max(16).optional(),
  /** Language into which client messages should be translated for this operator. */
  clientsTranslationLanguage: ClientLanguageTagSchema.optional(),
  /** The operator's default; a conversation-level choice may override it. */
  clientsTranslationMode: ClientsTranslationModeSchema.optional(),
  starred: z.array(z.object({
    type: z.enum(['channel', 'project', 'user']),
    id: z.string(),
  })).optional(),
  pushEnabled: z.boolean().optional(),
  // Focus is a deliberate, across-device pause: the client mutes in-app
  // attention cues while the worker withholds system push delivery.
  focusModeEnabled: z.boolean().optional(),
  // Per-event delivery controls default to enabled when absent so existing
  // users retain the current important-notifications behaviour.
  pushMessages: z.boolean().optional(),
  pushMentions: z.boolean().optional(),
  // Message text is visible by default; a person can keep sender/context
  // while withholding the body from every registered push endpoint.
  pushShowMessagePreviews: z.boolean().optional(),
  pushIncomingCalls: z.boolean().optional(),
  pushBudgetAlerts: z.boolean().optional(),
  // A scheduled task that stopped running. Its own switch rather than a share
  // of budget alerts: silencing spend warnings must not silence the discovery
  // that automation has died, which is a different question entirely.
  pushTriggerHealth: z.boolean().optional(),
  pushAssignedWork: z.boolean().optional(),
  pushPublishedKnowledge: z.boolean().optional(),
  // A Clients channel needs reconnecting, an agent needs help with a customer,
  // or a customer's automatic replies are paused (`clients_attention`). Absent
  // means on, like its siblings: not a Zod default, because this schema also
  // parses the per-key preferences PATCH, where a default would re-enable the
  // switch on every unrelated save.
  pushClientsAttention: z.boolean().optional(),
  // A coding session on the person's own computer is waiting for their
  // answer, finished a turn, failed or ended (`executor_session`). Absent
  // means on, for the same reason as the switch above.
  pushCodingSessions: z.boolean().optional(),
  // Which kinds of "a supervisor should know" an admin is alerted for
  // (`supervisor_concern`). Absent means the default set; safety is always
  // added on read (`supervisorAlertKindsOf`), so it cannot be switched off.
  supervisorAlertKinds: z.array(SupervisorConcernKindSchema).max(8).optional(),
  // `null` clears quiet hours via the partial-merge PATCH; absent leaves them unchanged.
  pushQuietHours: PushQuietHoursSchema.nullish(),
  // `organization` means "my organisation's colours, wherever I am" — a fixed
  // id, not an organisation id, because the preference is account-level and
  // follows the person into every organisation they belong to. It resolves to
  // the built-in default (Nessie) in one that has no palette.
  // docs/done/2026-09-05-organisation-custom-theme.md §5.1
  theme: ThemeChoiceSchema.optional(),
  fontScale: z.enum(['small', 'medium', 'large']).optional(),
  // Where an agent's conversations and a documents hierarchy are listed.
  // `classic` keeps them in the page: a conversations column beside an agent
  // DM, and the Documents Finder's Columns or List. `tree` lists them in the
  // menu on the left instead: conversations under the agent's row, and the
  // Finder's Tree. Absent reads as `classic`. Account-level like `theme`, so
  // it follows the person into every organisation they belong to.
  // docs/done/2026-09-29-navigation-style-preference.md
  navigationStyle: z.enum(['classic', 'tree']).optional(),
  // Which agent setup a person last used: `simple` asks a few questions and
  // picks the rest, `advanced` shows every option. Absent reads as `simple`.
  // Account-level, like `navigationStyle`: it is how a person likes to work,
  // not a fact about an agent. docs/plans/2026-10-05-agent-setup-modes.md
  agentSetupMode: z.enum(['simple', 'advanced']).optional(),
})
export type UserPreferences = z.infer<typeof UserPreferencesSchema>

// Avatar precedence (resolved by the client): the UnlikeOtherAI-hosted picture
// (relayed at GET /api/users/:id/avatar, 404 for an unlinked user) comes first
// — UOA owns the profile — then `avatarAttachmentId` (a locally uploaded
// avatar, only reachable in deployments with no UOA), then `avatarUrl` (the
// provider/Google picture), then initials.
export const MeUserSchema = z.object({
  id: UserIdSchema,
  email: z.string().email().nullable(),
  displayName: NonEmptyStringSchema.nullable(),
  avatarUrl: z.string().url().optional(),
  avatarAttachmentId: z.string().uuid().optional(),
  pronouns: z.string().optional(),
  roleIds: z.array(NonEmptyStringSchema),
  superAdmin: z.boolean().default(false),
  // Platform safeguarding reviewer: with `superAdmin`, opens Super users › Safeguarding.
  safeguardingReviewer: z.boolean().default(false),
  preferences: UserPreferencesSchema.optional(),
})
export type MeUser = z.infer<typeof MeUserSchema>

// Team navigation has its own selected-team admission and atomic nested write.
export const UpdatePreferencesSchema = UserPreferencesSchema.omit({ navigationSections: true })

// Set or clear the signed-in user's local avatar. `null` clears it, reverting
// to the provider picture / initials. Refused for a UOA session, whose profile
// picture is owned by UOA and changed through the relay
// (PUT/DELETE /api/auth/me/avatar/uoa).
export const UpdateMyAvatarRequestSchema = z.object({
  avatarAttachmentId: z.string().uuid().nullable(),
})
export type UpdateMyAvatarRequest = z.infer<typeof UpdateMyAvatarRequestSchema>

export const MeSessionSchema = z.object({
  sessionId: NonEmptyStringSchema,
  issuedAt: TimestampSchema,
  expiresAt: TimestampSchema.optional(),
  // The app the session belongs to, `work` (Nessie) or `family` (Nessie
  // Family), fixed when it was issued. Where a deployment keeps the two apart,
  // every team this answer names is of this interface; absent reads as work
  // (docs/standards/team-hosts.md, "Two apps, one sign-in").
  interface: TeamInterfaceFieldSchema,
})
export type MeSession = z.infer<typeof MeSessionSchema>

// A native shell names itself when it creates or renews a session. Browser
// sessions deliberately remain null: their browser and device are derived
// from the user-agent at the presentation boundary.
export const SessionClientTypeSchema = z.enum([
  'native-desktop',
  'native-ios',
  'native-android',
  'native-mobile',
])
export type SessionClientType = z.infer<typeof SessionClientTypeSchema>

export const SessionSummarySchema = z.object({
  sessionId: z.string().uuid(),
  userAgent: z.string().nullable(),
  clientType: SessionClientTypeSchema.nullable(),
  createdAt: z.string().datetime(),
  lastUsedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  current: z.boolean(),
})
export type SessionSummary = z.infer<typeof SessionSummarySchema>

export const MeContextSchema = z.object({
  organizationId: OrganizationIdSchema,
  projectId: ProjectIdSchema,
  teamId: TeamIdSchema,
  // The session's team's interface, so the admin picks its shell before first
  // paint in every sign-in mode (a UOA session lists no local memberships).
  teamInterface: TeamInterfaceFieldSchema,
  // Whether the signed-in person is a supervised member of the session's team
  // (docs/standards/member-supervision.md). Absent from an older answer, which
  // reads as not supervised.
  supervised: z.boolean().default(false),
  // The session's team is of the other app (its sign-in ended there), so the
  // session has no team in its own app yet: the app opens `appTeam` or asks
  // the person to make one, and shows nothing of this team. Only ever true
  // where a deployment keeps two apps (docs/standards/team-hosts.md, "Two
  // apps, one sign-in"); absent reads as false.
  outsideApp: z.boolean().default(false),
  channelId: ChannelIdSchema.nullish(),
  bootstrapMode: z.boolean(),
})
export type MeContext = z.infer<typeof MeContextSchema>

export const MeAuthSchema = z.object({
  providerId: NonEmptyStringSchema,
  providerType: AuthProviderResponseTypeSchema,
  autoRedirectToSso: z.boolean(),
  /** A local profile selector, never proof of authorization. */
  uoaSubject: z.string().min(1).max(256).optional(),
})
export type MeAuth = z.infer<typeof MeAuthSchema>

export const MeMembershipSchema = z.object({
  organizationId: OrganizationIdSchema,
  organizationName: z.string().optional(),
  role: z.string(),
  projects: z.array(z.object({
    projectId: ProjectIdSchema,
    projectName: z.string().optional(),
    teams: z.array(z.object({
      teamId: TeamIdSchema,
      teamName: z.string().optional(),
      // Everyone in the organisation is in this team. It is entered through
      // `switch-context` even from a UOA session (docs/standards/team-model.md).
      organizationWide: z.boolean().optional(),
      // `work` or `family`; absent (an older server or snapshot) reads as work.
      interface: TeamInterfaceFieldSchema,
    })),
  })),
})
export type MeMembership = z.infer<typeof MeMembershipSchema>

export const UoaTeamDirectoryEntrySchema = z.object({
  organizationId: z.string().min(1),
  teamId: z.string().min(1),
  // The local team id is only present when this person belongs to the Nessie
  // environment that mirrors the UOA team. It authorizes the team
  // picker to use the membership-scoped company-avatar relay.
  avatarTeamId: TeamIdSchema.optional(),
  // Public UOA-hosted image for directory entries that have not yet been
  // materialized as local Nessie teams. UOA may return a root-relative value,
  // but the API always exposes it here as an absolute HTTP(S) URL.
  avatarImageUrl: HttpUrlSchema.optional(),
  label: z.string().min(1),
  orgName: z.string().min(1).optional(),
  // The two labels a team's tenant hostname is built from,
  // `<teamSlug>.<orgSlug>.<baseDomain>`. UOA sends both in the directory for
  // exactly this reason — its own contract says they are "present so a product
  // can build a team's address without a second lookup" — and a team slug is
  // unique only inside its organisation, so neither is a hostname alone.
  //
  // Optional on the wire, like `orgName`: an older UOA build omits them, and a
  // missing slug must degrade to the app-wide link rather than hide the row.
  teamSlug: z.string().min(1).optional(),
  orgSlug: z.string().min(1).optional(),
  // The interface of the local team that mirrors this UOA team; `work` when
  // there is none yet or an older server omits it.
  interface: TeamInterfaceFieldSchema,
  active: z.boolean(),
})
export type UoaTeamDirectoryEntry = z.infer<typeof UoaTeamDirectoryEntrySchema>

export const UoaPendingTeamInviteSchema = z.object({
  inviteId: z.string().min(1),
  organizationId: z.string().min(1),
  teamId: z.string().min(1),
  teamName: z.string().min(1),
  // The inviting ORGANISATION's name, when UOA supplies it. An invitation can
  // come from an organisation the recipient does not belong to yet, and two
  // organisations on one domain routinely both own a team called "General" —
  // so a row that names only the team is ambiguous at best and unidentifiable
  // at worst. Optional on the wire: older UOA builds omit it, and a missing
  // name must degrade to the team name alone rather than hiding the row.
  orgName: z.string().min(1).optional(),
  invitedBy: z.string().min(1).optional(),
  expiresAt: TimestampSchema.optional(),
})
export type UoaPendingTeamInvite = z.infer<typeof UoaPendingTeamInviteSchema>

export const SetChannelMuteRequestSchema = z.object({
  muted: z.boolean(),
})
export type SetChannelMuteRequest = z.infer<typeof SetChannelMuteRequestSchema>

export const MeResponseSchema = z.object({
  user: MeUserSchema,
  session: MeSessionSchema,
  context: MeContextSchema,
  auth: MeAuthSchema,
  memberships: z.array(MeMembershipSchema).optional(),
  // Instance-level feature gates the admin needs in order to decide whether a
  // surface exists at all. A flag-off feature must leave no doorway behind —
  // a tab whose every request 404s is worse than no tab.
  features: z.object({ automaticMembership: z.boolean() }).optional(),
  uoaTeams: z.array(UoaTeamDirectoryEntrySchema).optional(),
  // Only while the session's own team is of the other app (its sign-in ended
  // there): the `uoaTeams` entry of the session's app it should enter, the
  // one the person was in last in this app or else a stable choice. Absent
  // when the session's team is in its app, or it has no team there at all.
  appTeam: z.object({ organizationId: z.string().min(1), teamId: z.string().min(1) }).optional(),
  // Present (including as []) only when this process has a verified UOA
  // directory response. A cold-cache local fallback has no invite knowledge.
  uoaPendingInvites: z.array(UoaPendingTeamInviteSchema).optional(),
  // The country this read came from, by its address (ISO 3166-1 alpha-2), or null when the address names none.
  // Only `GET /api/auth/me` sets it, afresh on each read; it prefills choices and is never stored.
  detectedCountry: z.string().regex(/^[A-Z]{2}$/).nullable().optional(),
})
export type MeResponse = z.infer<typeof MeResponseSchema>

export const OrganizationSummarySchema = z.object({
  id: OrganizationIdSchema,
  name: z.string(),
  role: z.string(),
  logoAttachmentId: z.string().uuid().nullable(),
  stripImageMetadata: z.boolean(),
  // True when this organisation is bound to an UnlikeOtherAI organisation, so
  // its name is UOA's and a rename is relayed there rather than stored here.
  // The id itself is deliberately not exposed — the client needs the fact, not
  // the external identifier.
  nameManagedExternally: z.boolean(),
  // The Organization section is gated by a live UOA role/capability read for
  // UOA-bound tenants. An outage is explicit so the UI never calls it a denial.
  administration: z.object({
    status: z.enum(['allowed', 'forbidden', 'unavailable']),
  }),
  // The organisation's authored colour seeds, or null. Read by every member —
  // it is what their theme renders from — and written only by an administrator.
  theme: OrganizationThemeSchema.nullable(),
})
export type OrganizationSummary = z.infer<typeof OrganizationSummarySchema>

// Owners/admins set or clear the org's round logo. `null` clears it.
export const UpdateOrganizationLogoRequestSchema = z.object({
  logoAttachmentId: z.string().uuid().nullable(),
})
export type UpdateOrganizationLogoRequest = z.infer<typeof UpdateOrganizationLogoRequestSchema>

// Owners/admins update the org profile: rename, set/clear the logo, and/or
// toggle EXIF/GPS metadata stripping on image uploads (default on). Each field
// is optional so a name-only or logo-only PATCH leaves the others intact;
// at least one must be present.
export const UpdateOrganizationRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    logoAttachmentId: z.string().uuid().nullable().optional(),
    stripImageMetadata: z.boolean().optional(),
    // `null` removes the palette; everyone who has not chosen a theme returns
    // to Sandstone. The seeds are re-evaluated server-side, so a palette that
    // fails a contrast floor cannot exist in the database whatever sent it.
    theme: OrganizationThemeSchema.nullable().optional(),
  })
  .refine(
    (body) =>
      body.name !== undefined ||
      body.logoAttachmentId !== undefined ||
      body.stripImageMetadata !== undefined ||
      body.theme !== undefined,
    {
      message: 'Provide a name, logoAttachmentId, stripImageMetadata or theme to update',
    },
  )
export type UpdateOrganizationRequest = z.infer<typeof UpdateOrganizationRequestSchema>

export const FeedbackRecordSchema = z.object({
  id: z.string().uuid(),
  title: z.string(),
  body: z.string(),
  attachmentId: z.string().uuid().nullable(),
  attachmentFilename: z.string().nullable(),
  githubIssueNumber: z.number().int().nullable(),
  githubIssueUrl: z.string().nullable(),
  status: z.string(),
  createdAt: z.string(),
})
export type FeedbackRecord = z.infer<typeof FeedbackRecordSchema>

export const CreateFeedbackRequestSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().min(1).max(20000),
  attachmentId: z.string().uuid().nullable().optional(),
})
export type CreateFeedbackRequest = z.infer<typeof CreateFeedbackRequestSchema>
