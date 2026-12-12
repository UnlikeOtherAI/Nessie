/**
 * Public cross-section facade for the `identity` section.
 *
 * Every other API section or platform module that needs identity domain facts
 * or shared contracts must import them exclusively through this module. When
 * `identity` is extracted into its own server, these exports become the typed
 * inter-service boundary.
 */

// Shared team / channel / project / call schemas historically housed in contracts/team.ts
export {
  AddChannelMemberBodySchema,
  CallRecordSchema,
  ChannelMentionAudienceRecordSchema,
  ChannelMentionAudienceUserIdsSchema,
  ChannelRecordSchema,
  CreateChannelBodySchema,
  CreateProjectBodySchema,
  DeletePersonalAssistantPresenceBodySchema,
  EmptyBodySchema,
  ProjectMemberRecordSchema,
  ProjectRecordSchema,
  StartChannelConversationBodySchema,
  UpdateChannelBodySchema,
  UpdateProjectBodySchema,
  type CallRecord,
  type ChannelRecord,
  type PersonalAssistantPresenceParticipant,
} from './contracts/team.js'

// Accounts read facade (used by admin overview counts)
export { listCompanyAccounts } from './services/accounts/account-reads.js'
export type { AccountViewer } from './services/accounts/account-sources.js'

// Auth & local session scope (used by request admission & session issuers)
export {
  buildMeResponse,
  createActorContextFromClaims,
  LOCAL_AUTH_PROVIDER_ID,
} from './services/auth.js'
export { loadLocalSessionScope } from './services/local-session-scope.js'

// Organization & team display / mirroring (used by integrations & admin overview)
export { syncExternalOrganizationNames } from './services/external-organization.js'
export {
  resolveExternalTeamSelection,
  type ExternalAuthTeam,
} from './services/identity-display.js'
export { syncTeamInviteAlerts } from './services/team-invite-alerts.js'
export { mirrorExternalTeamName, syncExternalTeamNames } from './services/team-target.js'
export { resolveUoaTeamContext } from './services/team-context.js'
export { UoaSubjectConflictError } from './services/team-principal.js'

// Presence & push surface presence (used by realtime events & maintenance)
export { markConnected, touch } from './services/presence.js'
export {
  clearPushSurfacePresenceForUser,
  recordPushSurfacePresence,
  sweepStalePushSurfacePresence,
} from './services/push-surface-presence.js'

// Refresh session management (used by request admission, voice credentials & maintenance)
export {
  hasActiveUserSession,
  sweepExpiredUoaSessionCredentials,
} from './services/refresh-session-management.js'

// Users & avatars
export {
  getOrganizationMembership,
  getOrganizationUserRecord,
  listUsersForOrganization,
  loadSessionUserById,
} from './services/users.js'
export {
  AVATAR_CACHE_CONTROL,
  sendAvatarImage,
  sendAvatarNotFound,
} from './routes/avatar-response.js'
export { readAvatarUpload, sendAvatarRelayError } from './routes/avatar-upload.js'

// UOA directory, roster, auth, roles, session, and administration
export {
  buildConfigJwt,
  buildPublicJwks,
  isUoaConfigured,
  loadUoaSettings,
} from './services/uoa-auth.js'
export { rememberUoaTeamDirectory } from './services/uoa-directory-cache.js'
export {
  listOrganisationMemberInvitations,
  listOrganisationMembers,
  listTeamMembers,
  UoaRosterIdentityError,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  withUoaOrgRosterSubjectAssertion,
  withUoaRosterSubjectAssertion,
  type UoaRosterDeps,
} from './services/uoa-org-roster.js'
export {
  resolveOrganizationAdministrationAccess,
  type OrganizationAdministrationAccess,
} from './services/uoa-organization-administration.js'
export {
  authorizeUoaRequest,
  type UoaRequestAuthorization,
} from './services/uoa-request-authorization.js'
export { mapUoaMemberRole, UoaUnrecognizedRoleError } from './services/uoa-roles.js'
export { type UoaTeamDirectory } from './services/uoa-session.js'
export { parseUoaTeamDirectoryPayload } from './services/uoa-team-directory.js'
