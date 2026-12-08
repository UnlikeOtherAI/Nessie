import type { PrismaClient } from '@prisma/client'
import type {
  AppConnectionStatus,
  AppCustomAudience,
  AppDetailRecord,
  AuthorizedActionContext,
  McpCatalogAuthMethod,
  McpServerScopeType,
} from '@nessie/schemas'

import type { ManagerFactory } from '../mcp-instance-probe.js'
import type { OAuthStateStore, SecretStore } from '../mcp-oauth.js'
import type { OAuthDiscoveryOptions } from '../oauth-discovery.js'
import type { McpUrlSafetyOptions } from '../mcp-security.js'
import type { SecretResolver } from '../secret-resolver.js'
import type { discoverMcpEndpoint } from '../discovery.js'

/** The three decisions the Connect flow can return to its caller. */
export type AppConnectOutcome =
  | { status: 'connected'; connectionId: string }
  | { status: 'authorize'; connectionId: string; authorizationUrl: string }
  | { status: 'needs_secret'; connectionId: string }
  /** `serviceAccount`: the client is a service account's id and secret, with no browser sign-in. */
  | { status: 'needs_client'; connectionId: string; serviceAccount?: true }

/** Dependencies shared by connect, reconnect, and custom-server connection. */
export type AppConnectContext = {
  discoverEndpoint?: typeof discoverMcpEndpoint
  prisma: PrismaClient
  actorContext: AuthorizedActionContext
  oauth: {
    clientResolution?: import('../oauth-client-resolution.js').OAuthClientResolutionConfig
    callbackUrl: string
    stateStore?: OAuthStateStore
    secretStore?: SecretStore
    discovery?: OAuthDiscoveryOptions
    resolveHost?: McpUrlSafetyOptions['resolveHost']
    /** Binds an agent-requested OAuth callback to this card attempt. */
    requestBinding?: { requestId: string; attemptRevision: number }
    /**
     * This attempt's values for the app's declared connection fields: where a
     * templated sign-in happens (`oauth-connection-destination.ts`). Absent,
     * a reconnect signs in again where the current credential was issued.
     */
    connectionFields?: unknown
  }
  secretResolver?: SecretResolver
  managerFactory?: ManagerFactory
}

export type ConnectAppInput = {
  connectionId?: string
  customAudience?: AppCustomAudience
  accountLabel?: string
  /** `/admin/apps/:slug`'s identifier — a slug, or an id for a slug-less row. */
  identifier: string
  scopeType?: McpServerScopeType
  scopeId?: string
}

export type ConnectAppResult = {
  app: AppDetailRecord
  scope: { scopeType: McpServerScopeType; scopeId: string }
  outcome: AppConnectOutcome
}

export type ConnectStep = 'probe' | 'oauth' | 'secret'

/** What this app needs from this person next. */
export const chooseConnectStep = (
  authMethod: McpCatalogAuthMethod,
  hasCredential: boolean,
  reauthorize = false,
): ConnectStep => {
  if (authMethod === 'oauth2') return reauthorize || !hasCredential ? 'oauth' : 'probe'
  if (authMethod === 'none') return 'probe'
  return hasCredential && !reauthorize ? 'probe' : 'secret'
}

export type RefreshCapabilitiesResult = {
  connectionId: string
  status: AppConnectionStatus
  toolCount: number
}

export type DisconnectedApp = {
  connectionId: string
  catalogEntryId: string
  scopeType: McpServerScopeType
  scopeId: string
}
