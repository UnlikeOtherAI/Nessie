import { assertCurrentTeamContent, readTeamContentContext, runInTeamContent } from './team-content-context'
import { accessTokenTiming } from './access-token-timing'
import {
  createApiClient as createCoreApiClient,
  type AdmissionRecovery,
  type ApiClient,
} from '@nessie/client-core'

export type { ApiClient }

export { getBaseUrl } from './api-base-url'
import { getBaseUrl } from './api-base-url'

/**
 * The executor connects directly, so it cannot use the browser's Vite proxy.
 * The origin comes from the pairing invitation the API mints, or from
 * `VITE_API_PUBLIC_URL` when this build declares one of its own.
 */
export const resolveExecutorApiOrigin = (configuredOrigin?: string): string => {
  const origin = configuredOrigin?.trim()
  if (!origin) {
    throw new Error(
      'The pairing invitation carried no API origin and this build sets no '
        + 'VITE_API_PUBLIC_URL; set NESSIE_API_PUBLIC_URL on the API or '
        + 'VITE_API_PUBLIC_URL on the admin build.',
    )
  }
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol')
    return parsed.origin
  } catch {
    throw new Error(
      'The executor API origin must be an absolute http(s) URL '
        + '(NESSIE_API_PUBLIC_URL / VITE_API_PUBLIC_URL).',
    )
  }
}

/**
 * A client for the session's own reads that are not team content: today the
 * tenant address check (`GET /api/hosts/team`), which runs beside the startup
 * `/me` before any content is admitted. It is deliberately not bound to a
 * content generation, so the activation `/me` triggers does not abort it; its
 * answers are dropped at every session boundary instead, because
 * `clearPrivateSessionQueries` removes every authenticated tenant-host query.
 * Never use it for a read whose answer belongs to one team's content.
 */
export const createSessionReadClient = (
  token: string | null,
  onUnauthorized: () => Promise<string | null>,
  admission: AdmissionRecovery,
  renewBeforeRequest: (token: string | null) => Promise<string | null> | null,
): Pick<ApiClient, 'get'> => {
  const client = createCoreApiClient({ admission, baseUrl: getBaseUrl(), onUnauthorized, renewBeforeRequest, token })
  return { get: client.get }
}

export type SessionClientAuth = {
  admission: AdmissionRecovery
  refreshAccessToken: (expected?: { mode: 'imported' | 'renewable'; token: string | null }) => Promise<string | null>
  sessionMode: 'imported' | 'renewable'
}

/**
 * A session-scoped client for tenant host/address lookups and handoff minting
 * that is not bound to a team-content generation. Wires pre-flight expired-JWT
 * renewal, single 401 refresh-and-retry, and request-admission recovery so
 * handoff callers never fail permanently on a cached snapshot JWT that expired
 * during a deploy or tab sleep.
 */
export const createSessionAuthClient = (
  token: string | null,
  auth: SessionClientAuth,
): Pick<ApiClient, 'get' | 'post'> => {
  const renew = () => auth.refreshAccessToken({ mode: auth.sessionMode, token })
  const client = createCoreApiClient({
    admission: auth.admission,
    baseUrl: getBaseUrl(),
    onUnauthorized: renew,
    renewBeforeRequest: renewExpiredBearer(auth.sessionMode, renew),
    token,
  })
  return { get: client.get, post: client.post }
}

/**
 * The pre-flight renewal every product request makes (`renewBeforeRequest`):
 * a renewable bearer whose own `exp` has passed waits for the session
 * coordinator's one in-flight refresh — started by the return-event renewal
 * or by the first request to ask — instead of being sent to fail with a 401.
 * Anything else is sent as it is; an opaque bearer is the server's to judge.
 */
export const renewExpiredBearer = (
  mode: 'imported' | 'renewable',
  refresh: () => Promise<string | null>,
) => (current: string | null): Promise<string | null> | null =>
  current && mode === 'renewable' && accessTokenTiming(current) === 'expired' ? refresh() : null

export const getExecutorApiOrigin =(invitationApiBaseUrl?: string): string =>
  resolveExecutorApiOrigin(import.meta.env?.VITE_API_PUBLIC_URL || invitationApiBaseUrl)

export const createApiClient = (
  token: string | null,
  onUnauthorized?: () => Promise<string | null>,
  admission?: AdmissionRecovery,
  renewBeforeRequest?: (token: string | null) => Promise<string | null> | null,
): ApiClient => {
  const context = readTeamContentContext()
  const client = createCoreApiClient({
    baseUrl: getBaseUrl(), token,
    renewBeforeRequest: renewBeforeRequest ? (current) => {
      const renewal = renewBeforeRequest(current)
      return renewal && (async () => {
        assertCurrentTeamContent(context)
        const renewed = await renewal
        assertCurrentTeamContent(context)
        return renewed
      })()
    } : undefined,
    onUnauthorized: onUnauthorized ? async () => {
      assertCurrentTeamContent(context)
      const renewed = await onUnauthorized()
      assertCurrentTeamContent(context)
      return renewed
    } : undefined,
    admission: admission ? {
      admitted: admission.admitted,
      refused: async (refusal) => {
        assertCurrentTeamContent(context)
        const renewed = await admission.refused(refusal)
        assertCurrentTeamContent(context)
        return renewed
      },
    } : undefined,
  })
  return {
    get: (...args) => runInTeamContent(context, () => client.get(...args)),
    getPage: (...args) => runInTeamContent(context, () => client.getPage(...args)),
    postPage: (...args) => runInTeamContent(context, () => client.postPage(...args)),
    post: (...args) => runInTeamContent(context, () => client.post(...args)),
    patch: (...args) => runInTeamContent(context, () => client.patch(...args)),
    put: (...args) => runInTeamContent(context, () => client.put(...args)),
    delete: (...args) => runInTeamContent(context, () => client.delete(...args)),
  }
}

// Re-export the shared API data-shape + schema types so existing
// `import { ... } from './api-client'` call sites keep working.
export type {
  AgentModelOption,
  AgentActivityResponse,
  AgentChild,
  AgentMessage,
  AgentOwner,
  AgentRecord,
  AgentStatusResponse,
  AgentTriggerActivityRecord,
  AgentTriggerDeliveryRecord,
  AgentTriggerRecord,
  AuthProviderDescriptor,
  BootstrapModeResponse,
  BuildMeProjectHandoffIntent,
  BuildMeProjectHandoffRequest,
  CallParticipantRecord,
  CallRecord,
  ChannelRecord,
  AgentBrowserLoginRecord,
  AgentBrowserRecord,
  AgentBrowserTabRecord,
  AgentBrowserTabsResponse,
  DirectBrowserResponse,
  DirectBrowserSession,
  CloudBrowserConnectionRecord,
  MailboxConnectionDiagnosis,
  MailboxConnectionRecord,
  MailboxConnectionScope,
  MailboxDiscoveryResult,
  MailboxLegDiagnosis,
  MailboxLegFailure,
  MailboxTransportSecurity,
  CloudBrowserScope,
  CloudBrowserSessionDetail,
  CloudBrowserSessionSummary,
  MyBrowserLoginRecord,
  CommsCapabilityState,
  CommsConnectionDetail,
  CommsConnectionListResponse,
  CommsConnectionStartResponse,
  CommsConnectionStatus,
  CommsConnectionSummary,
  CommsProvider,
  CommsProviderAvailability,
  CommsProvidersResponse,
  CommsResourceRecord,
  CommsResourcesPatchRequest,
  CommsResourceToggle,
  CommsSyncJobRecord,
  CommsSyncPhase,
  CommsSyncStatus,
  GlobalAgentHomeResponse,
  GoogleCapabilityId,
  CreateFeedbackRequest,
  DeepTestReviewDepth,
  DeepTestReviewHandoffRequest,
  DeepWaterResearchDepth,
  DeepWaterAgentAccessResponse,
  DeepWaterAgentAccessTarget,
  ExecutorAccessChangeRequest,
  ExecutorAccessChangeResponse,
  ExecutorAccessViewResponse,
  ExecutorRecordResponse,
  FavoriteRecord,
  FavoriteTargetType,
  FeedbackRecord,
  IntegratedProductAuthMode,
  IntegratedProductCategory,
  IntegratedProductHealthStatus,
  IntegratedProductInstallState,
  IntegratedProductResponse,
  IntegrationPluginAvailability,
  IntegrationPluginInstallMode,
  IntegrationPluginManifest,
  IntegrationPluginPrivacyTier,
  IntegrationPluginSurfaceStatus,
  IntegrationUiCard,
  IntegrationUiCardAction,
  IntegrationUiCardField,
  IntegrationUiCardStatus,
  MeResponse,
  MessageReaction,
  MessageSearchResult,
  OrganizationSummary,
  PresenceEntry,
  PresenceListResponse,
  PresenceManualState,
  PresenceState,
  PersonalAssistantBootstrapResponse,
  PersonalAssistantConfigSummary,
  PersonalAssistantInstanceRecord,
  PersonalAssistantPresenceParticipant,
  PersonalAssistantStateResponse,
  ProjectMemberRecord,
  ProjectRecord,
  ProductAccountLinkRecord,
  ProductAccountLinkStatus,
  ProductIntegrationRunStatus,
  ProductMcpInstallationRecord,
  ProductTeamEnablementAuthority,
  ProductTeamEnablementRecord,
  SetProductTeamEnablementRequest,
  SetDeepWaterAgentAccessRequest,
  SessionState,
  TeamRecord,
  ThreadMessageRecord,
  ThreadRecord,
  ToolCallEntry,
  ToolDescriptor,
  UnreadDirectMessagePreview,
  UnreadDirectMessageRecord,
  UnreadDirectMessagesResponse,
  UserActiveStatus,
  UserRecord,
  UserStatusRecord,
  UserStatusRuleRecord,
  UserStatusRuleScope,
  UserStatusScheduleKind,
  UserStatusScheduleRecord,
  WorkflowInstallationRecord,
  WorkflowRunDetail,
  WorkflowRunRecord,
  WorkflowRunStatus,
  WorkflowStepRunRecord,
  WorkflowStepSamplesRecord,
  WorkflowStepRunStatus,
  WorkflowTemplateRecord,
} from '@nessie/client-core'
