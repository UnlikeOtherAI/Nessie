import { registerCommsConnectorsFromEnv } from '@nessie/comms-providers'
import { createPgSecretStore } from '@nessie/mcp-manage'
import { createDeepCrmMcpIdentityServiceFromEnv } from '@nessie/runtime'

import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { defineApiSection } from '../../platform/section.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { CommsSectionDeps } from './deps.js'
import { registerAgentEmailDraftRoutes } from './routes/agent-email-draft.js'
import { registerAgentEmailInboundRoutes } from './routes/agent-email-inbound.js'
import { registerAgentMailboxRoutes } from './routes/agent-mailbox.js'
import { registerCommsConnectionRoutes } from './routes/comms-connections.js'
import { registerCommsMetaWebhookRoutes } from './routes/comms-meta-webhooks.js'
import { registerCommsWebhookRoutes } from './routes/comms-webhooks.js'
import { registerCommsContactRoutes } from './routes/comms/contacts.js'
import { registerCommsCustomerAuthorityRoutes } from './routes/comms/customer-authorities.js'
import { registerCommsCustomerReadRoutes } from './routes/comms/customer-read.js'
import { registerCommsMetaConnectRoutes } from './routes/comms/meta-connect.js'
import { resolveCommsMetaRuntime } from './routes/comms/meta-runtime.js'
import { registerCommsOverviewRoutes } from './routes/comms/overview.js'
import { registerConnectedMailRoutes } from './routes/connected-mail.js'
import { registerCustomerCommsAutomationRoutes } from './routes/customer-comms-automation.js'
import { registerCustomerCommsConversationRoutes } from './routes/customer-comms-conversations.js'
import { registerCustomerCommsDispositionRoutes } from './routes/customer-comms-dispositions.js'
import { registerCustomerCommsEndpointAgentRoutes } from './routes/customer-comms-endpoint-agents.js'
import { registerCustomerCommsEndpointLifecycleRoutes } from './routes/customer-comms-endpoint-lifecycle.js'
import { registerCustomerCommsEndpointRoutes } from './routes/customer-comms-endpoints.js'
import { registerCustomerCommsMessageRoutes } from './routes/customer-comms-messages.js'
import { registerCustomerCommsReplyRoutes } from './routes/customer-comms-replies.js'
import { registerGmailDraftRoutes } from './routes/gmail-drafts.js'
import { registerMailboxConnectionRoutes } from './routes/mailbox-connections.js'
import { registerMailboxRoutes } from './routes/mailbox.js'

export type { CommsSectionDeps } from './deps.js'

/**
 * The `comms` API section (`/api/v1/comms/*`).
 *
 * Owns:
 * - customer comms endpoints, conversations, messages, replies, dispositions,
 *   automations, overview, contacts, CRM authorities & customers,
 * - provider OAuth connections (Slack, Google, Microsoft, Meta) & webhooks,
 * - connected mail (`/mail/*`), Gmail drafts & send grants (`/gmail/*`),
 * - SMTP/IMAP mailbox connections (`/mailbox-connections/*`),
 * - internal agent mailbox queue (`/mailbox/*`),
 * - hosted agent email mailboxes, drafts & SNS inbound (`/agent-email/*`,
 *   `/agents/:agentId/mailbox*`).
 */
export const commsSection = defineApiSection<'comms', CommsSectionDeps, RouteDeps>({
  name: 'comms',
  selectDeps: (rootDeps) => ({
    allowedCorsOrigins: rootDeps.allowedCorsOrigins,
    authSecret: rootDeps.authSecret,
    config: rootDeps.config,
    deepCrmMcpIdentity: rootDeps.deepCrmMcpIdentity ?? null,
    encryptionKeyRing: rootDeps.encryptionKeyRing,
    isJsonContentType: rootDeps.isJsonContentType,
    mcpSecretStore: rootDeps.mcpSecretStore,
    parseHeaderValue: rootDeps.parseHeaderValue,
    prisma: rootDeps.prisma,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireOwner: rootDeps.requireOwner,
    requireUserActor: rootDeps.requireUserActor,
    sharedModelClient: rootDeps.sharedModelClient ?? null,
  }),
  registerRoutes: (app, deps) => {
    registerMailboxRoutes(app, deps)
    registerCommsConnectionRoutes(app, deps)
    registerCommsCustomerAuthorityRoutes(app, deps)
    registerCommsCustomerReadRoutes(app, deps)
    registerCommsContactRoutes(app, deps)
    // Facebook and Instagram in Clients: the Meta app is read once, here, and its
    // one Graph client is shared by every route that talks to Meta.
    const commsMeta = resolveCommsMetaRuntime(process.env, {
      warn: (message) => app.log.warn(message),
    })
    registerCustomerCommsEndpointRoutes(app, deps)
    registerCommsOverviewRoutes(app, deps)
    registerCustomerCommsEndpointLifecycleRoutes(app, deps, commsMeta)
    registerCustomerCommsConversationRoutes(app, deps, commsMeta)
    registerCustomerCommsAutomationRoutes(app, deps)
    registerCustomerCommsEndpointAgentRoutes(app, deps)
    registerCustomerCommsReplyRoutes(app, deps, commsMeta)
    registerCommsMetaConnectRoutes(app, deps, commsMeta)
    registerCustomerCommsDispositionRoutes(app, deps)
    registerCustomerCommsMessageRoutes(app, deps)
    registerGmailDraftRoutes(app, deps)
    registerCommsWebhookRoutes(app, deps)
    registerCommsMetaWebhookRoutes(app, deps, commsMeta)
    registerAgentEmailInboundRoutes(app, deps)
    registerAgentEmailDraftRoutes(app, deps)
    registerAgentMailboxRoutes(app, deps)
    registerMailboxConnectionRoutes(app, deps)
    registerConnectedMailRoutes(app, deps)
  },
})

/**
 * Boot the `comms` section as a standalone Fastify server with only its own
 * dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildCommsApp = async (options: {
  deps?: Partial<CommsSectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  registerCommsConnectorsFromEnv(process.env)

  const deps: CommsSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    authSecret: serverContext.authSecret,
    config: serverContext.config,
    deepCrmMcpIdentity: createDeepCrmMcpIdentityServiceFromEnv(process.env),
    encryptionKeyRing: serverContext.encryptionKeyRing,
    isJsonContentType: serverContext.isJsonContentType,
    mcpSecretStore: createPgSecretStore(serverContext.prisma, serverContext.encryptionKeyRing, {
      refPrefix: 'secret_mcp_',
    }),
    parseHeaderValue: serverContext.parseHeaderValue,
    prisma: serverContext.prisma,
    requireActorContext: serverContext.requireActorContext,
    requireOwner: serverContext.requireOwner,
    requireUserActor: serverContext.requireUserActor,
    sharedModelClient: null,
    ...options.deps,
  }

  return buildSectionApp(commsSection, { deps, serverContext })
}
