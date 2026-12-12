import {
  createFileService,
  createLedgerIdentityServiceFromEnv,
  getStorage,
} from '@nessie/runtime'

import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { defineApiSection } from '../../platform/section.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { MessagingSectionDeps } from './deps.js'
import { registerActivityRoutes } from './routes/activity.js'
import { registerAlertRoutes } from './routes/alerts.js'
import { registerCallRoutes } from './routes/calls.js'
import { registerChannelRoutes } from './routes/channels.js'
import { registerDeviceRoutes } from './routes/devices.js'
import { registerFavoriteRoutes } from './routes/favorites.js'
import { registerMeetingLinkRoutes } from './routes/meeting-links.js'
import { registerSearchRoutes } from './routes/search.js'
import { registerThreadRoutes } from './routes/threads.js'
import { registerVoiceRoutes } from './routes/voice.js'
import { registerWebPushRoutes } from './routes/web-push.js'

export type { MessagingSectionDeps } from './deps.js'

/**
 * The `messaging` API section (`/api/v1/messaging/*`).
 *
 * Owns:
 * - channels, channel directory, channel members, and DMs,
 * - threads, messages, replies, reactions, read state, document streams, and SSE stream,
 * - message search, announcement confirmations, and thread activity,
 * - calls, meeting links, and voice sessions/enrolment/dictation,
 * - favorites, alerts, realtime activity WebSocket, device tokens, and Web Push.
 */
export const messagingSection = defineApiSection<'messaging', MessagingSectionDeps, RouteDeps>({
  name: 'messaging',
  selectDeps: (rootDeps) => ({
    allowedCorsOrigins: rootDeps.allowedCorsOrigins,
    authSecret: rootDeps.authSecret,
    buildChannelRealtimeScopes: rootDeps.buildChannelRealtimeScopes,
    config: rootDeps.config,
    createAgentVisibilityScope: rootDeps.createAgentVisibilityScope,
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    fileService: rootDeps.fileService,
    filterAuthorizedScopes: rootDeps.filterAuthorizedScopes,
    getChannelIfMember: rootDeps.getChannelIfMember,
    getVisibleChannel: rootDeps.getVisibleChannel,
    ledgerIdentity: rootDeps.ledgerIdentity,
    loadPersonalAssistantState: rootDeps.loadPersonalAssistantState,
    messageMemoryCaptureConfig: rootDeps.messageMemoryCaptureConfig,
    prisma: rootDeps.prisma,
    rateLimiter: rootDeps.rateLimiter,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireOrgAdmin: rootDeps.requireOrgAdmin,
    requireUserActor: rootDeps.requireUserActor,
    sharedModelClient: rootDeps.sharedModelClient,
    teamHostBaseDomain: rootDeps.teamHostBaseDomain,
  }),
  registerRoutes: (app, deps) => {
    registerChannelRoutes(app, deps)
    registerCallRoutes(app, deps)
    registerMeetingLinkRoutes(app, deps)
    registerDeviceRoutes(app, deps)
    registerWebPushRoutes(app, deps)
    registerFavoriteRoutes(app, deps)
    registerAlertRoutes(app, deps)
    registerThreadRoutes(app, deps)
    registerSearchRoutes(app, deps)
    registerActivityRoutes(app, deps)
    registerVoiceRoutes(app, deps)
  },
})

/**
 * Boot the `messaging` section as a standalone Fastify server with only its
 * own dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildMessagingApp = async (options: {
  deps: Partial<MessagingSectionDeps> & Pick<MessagingSectionDeps, 'realtimeHub'>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const fileService = options.deps.fileService ?? createFileService({
    prisma: serverContext.prisma,
    storage: getStorage(serverContext.config.storage),
    maxUploadBytes: serverContext.config.storage.maxUploadBytes,
    signedDownloadMinBytes: serverContext.config.storage.signedDownloadMinBytes,
  })
  const ledgerIdentity = options.deps.ledgerIdentity !== undefined
    ? options.deps.ledgerIdentity
    : createLedgerIdentityServiceFromEnv(serverContext.prisma)

  const deps: MessagingSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    authSecret: serverContext.authSecret,
    buildChannelRealtimeScopes: serverContext.buildChannelRealtimeScopes,
    config: serverContext.config,
    createAgentVisibilityScope: serverContext.createAgentVisibilityScope,
    encryptionKeyRing: serverContext.encryptionKeyRing,
    fileService,
    filterAuthorizedScopes: serverContext.filterAuthorizedScopes,
    getChannelIfMember: serverContext.getChannelIfMember,
    getVisibleChannel: serverContext.getVisibleChannel,
    ledgerIdentity,
    loadPersonalAssistantState: serverContext.loadPersonalAssistantState,
    messageMemoryCaptureConfig: options.deps.messageMemoryCaptureConfig ?? null,
    prisma: serverContext.prisma,
    rateLimiter: serverContext.rateLimiter,
    realtimeHub: options.deps.realtimeHub,
    requireActorContext: serverContext.requireActorContext,
    requireOrgAdmin: serverContext.requireOrgAdmin,
    requireUserActor: serverContext.requireUserActor,
    sharedModelClient: options.deps.sharedModelClient ?? null,
    teamHostBaseDomain: serverContext.teamHostBaseDomain,
    ...options.deps,
  }

  return buildSectionApp(messagingSection, { deps, serverContext })
}
