import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { createCustomerImportDeps } from '../services/comms/customer-import/create-deps.js'
import { CustomerImportError } from '../services/comms/customer-import/errors.js'
import { readImportSourceApps } from '../services/comms/import-sources/connect.js'
import { createCrmMessageSuggestionDeps } from '../services/comms/crm-message-suggestion-service.js'
import { CrmSuggestionDecisionError } from '../services/comms/crm-message-suggestion-decisions.js'
import { CrmRecordError } from '../services/comms/crm-records/provider.js'
import type { EmailDocumentLinks } from '@nessie/team-admin/email-document-links'
import { EmailMediaError } from '@nessie/team-admin/email-media'
import { createApiEmailDocumentLinks } from '../services/email-media.js'
import { PublicOriginConfigError } from '../lib/public-origin.js'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { FileTooLargeError, PreparedUoaReadExpired, QuotaExceededError, type FileService,
  type ModelClient } from '@nessie/runtime'
import {
  CommsMailboxReplyError,
  CommsMetaConnectionError,
  UoaRosterUnavailableError,
  CommsEndpointAgentError,
  CommsEndpointServiceError,
  CommsSourceAuthorityError,
  CustomerProviderError,
  NewsletterError,
  MailboxSignatureSettingsError,
  OutboxError,
  SelectedTeamManagementError,
  OutreachError,
  SmsDomainError,
  SmsProviderError,
  type CommsSmsRuntime,
} from '@nessie/team-admin'

import { createAddressSignatureService } from '../services/email-signature-address-settings.js'
import { createCompanySignatureService, SignatureActionError } from '../services/email-signature-company.js'
import type { CommsMetaRuntime } from '../routes/comms/meta-runtime.js'
import type { RouteDeps } from '../routes/types.js'
import { createNewsletterRouteContext, type NewsletterRouteContext } from '../routes/comms/newsletter-context.js'
import type { SmsAuthorityDeps } from '../services/comms/sms-authority.js'
import { deepCrmConnectionFor } from '../services/comms/customer-provider-resolution.js'
import { createConversationRecordsReader } from '../services/comms/conversation-records-reader.js'
import { ClientsDraftPreviewError, readClientsDraftPreview, readConversationClientsDraftPreview } from '../services/comms/draft-preview.js'
import { prepareCommsSenderRequest, type CommsSenderPrepare } from '../services/comms/sender-prepare.js'
import { CommsSenderRequestError } from '../services/comms/sender-request.js'
import { CommsTicketError } from '../services/comms/conversation-ticket-context.js'
import {
  createConversationTicketActions, type ConversationTicketActions,
} from '../services/comms/conversation-ticket-actions.js'
import { CommsConversationChangeError } from '../services/comms/conversation-changes.js'
import { resolveCommsConversationScope } from '../services/comms/conversation-query.js'
import { createContactServiceDeps, type ContactServiceDeps } from '../services/comms/contacts/deps.js'
import { ContactActionError } from '../services/comms/contacts/errors.js'
import type { CommsLifecycleReader, CommsStagesReader } from '../services/comms/overview-lifecycle.js'
import { CommsReplyFailure } from '../services/comms/reply.js'
import type { OutboxDeps } from '../services/comms/outbox.js'
import { CommsSmsSendFailure } from '../services/comms/sms-send.js'
import { createCommsEndpointServiceAccess } from '../services/comms/endpoint-services.js'
import {
  createCommsEndpointAgentAccess, type CommsEndpointAgentAccess,
} from '../services/comms/endpoint-agent-access.js'
import { createOutreachServices } from '../services/comms/outreach/create-services.js'
import { OutreachForbiddenError } from '../services/comms/outreach/authority.js'
import type { OutreachServices } from '../services/comms/outreach/services.js'
import type { createCommsTranslationActions } from '../services/comms/translation-actions.js'
import { CommsTranslationError } from '../services/comms/translation.js'
import type { WhatsAppTemplateRuntime } from '../services/comms/whatsapp-templates/client.js'
import { outboxTrackingSettings } from '../services/comms/outbox-tracking.js'
import { MessageUploadError } from '../services/message-upload.js'
import { createChannelSync } from '../services/comms/channels.js'
import { CommsChannelError } from '../services/comms/channel-error.js'
import { createMcpCrmRuntime, type McpCrmRuntime } from './clients-crm-runtime.js'
import type { TelephoneModel } from '../services/voice/telephony/phone-paid-admission.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'

/**
 * What the Clients tools are built with: the same contact, stage, send and
 * model dependencies the Clients routes are, made once per process by the
 * composition root.
 *
 * One difference, deliberately: a program is never a human agent to Meta.
 * Meta's HUMAN_AGENT tag stretches a Facebook or Instagram reply window to
 * seven days for a person answering by hand; a program answering for a person
 * keeps the standard 24 hours, as Nessie's own agents do
 * (docs/standards/clients-meta-channels.md).
 */
export type McpChannelManagement = {
  deps: Pick<RouteDeps, 'prisma' | 'config' | 'encryptionKeyRing' | 'uoaAssuranceResolver' | 'uoaIdentityDirectory'>
  meta: CommsMetaRuntime | null
  sync: ReturnType<typeof createChannelSync>
}

export type McpClientsRuntime = {
  translation?: ReturnType<typeof createCommsTranslationActions>
  trackingSettings?: (actor: AuthorizedActionContext, enabled?: boolean) =>
    Promise<{ enabled: boolean; canManage: boolean }>
  signatures?: {
    company: ReturnType<typeof createCompanySignatureService>
    addresses: ReturnType<typeof createAddressSignatureService>
    files: Pick<RouteDeps, 'prisma' | 'fileService'>
  }
  crm?: McpCrmRuntime
  crmSuggestions?: ReturnType<typeof createCrmMessageSuggestionDeps>
  imports?: {
    service: ReturnType<typeof createCustomerImportDeps>
    apps: ReturnType<typeof readImportSourceApps>
    secretResolver: ReturnType<typeof createMcpSecretResolver>
  }
  records?: ReturnType<typeof createConversationRecordsReader>
  /** Draft and create a linked ticket, as the conversation's own page does. */
  tickets?: ConversationTicketActions
  readDraft?: (actor: AuthorizedActionContext, conversationId: string, approvalId?: string) =>
    ReturnType<typeof readConversationClientsDraftPreview>
  prepareSender?: CommsSenderPrepare
  smsAuthority?: SmsAuthorityDeps
  contacts: ContactServiceDeps
  newsletter?: Pick<NewsletterRouteContext, 'adminOrigin' | 'contacts' | 'sending'> & {
    secretStore: RouteDeps['mcpSecretStore']
  }
  outreach: OutreachServices
  services: ReturnType<typeof createCommsEndpointServiceAccess>
  /** The channel agents service the channel page uses; optional for partial test runtimes. */
  endpointAgents?: CommsEndpointAgentAccess
  channelManagement?: McpChannelManagement
  whatsapp: WhatsAppTemplateRuntime | null
  modelClient: ModelClient | null
  rateLimiter?: RouteDeps['rateLimiter']
  outbox?: Pick<OutboxDeps, 'uoaAssuranceResolver' | 'uoaIdentityDirectory' | 'publicAssetUrl' | 'sendMailbox'>
    & Pick<RouteDeps, 'buildChannelRealtimeScopes' | 'realtimeHub'> & {
    emailDocumentLinks?: Pick<EmailDocumentLinks, 'findActive' | 'describe'>
  }
  send: {
    encryptionSecret: RouteDeps['encryptionKeyRing']
    fileService: FileService
    meta: { client: CommsMetaRuntime['client']; humanAgentTag: false } | null
    sms: CommsSmsRuntime | null
    threadTokenSecret: string
  }
  stages: CommsStagesReader
  lifecycle?: CommsLifecycleReader
  numberAdministration?: {
    deps: RouteDeps
    sms: CommsSmsRuntime | null
    resolveTelephoneModel?: (agentId: string) => Promise<TelephoneModel | null>
  }
}

const createMcpEmailDocumentLinks = (): Pick<EmailDocumentLinks, 'findActive' | 'describe'> => {
  const { findActive, describe } = createApiEmailDocumentLinks()
  return { findActive, describe }
}

export const createMcpClientsRuntime = (
  deps: RouteDeps,
  input: { meta: CommsMetaRuntime | null; sms: CommsSmsRuntime | null; stages: CommsStagesReader;
    lifecycle?: CommsLifecycleReader; translation?: ReturnType<typeof createCommsTranslationActions>;
    logger?: Parameters<typeof createCompanySignatureService>[1] & Parameters<typeof prepareCommsSenderRequest>[1];
    whatsapp?: WhatsAppTemplateRuntime | null; outboxTransport?: Pick<OutboxDeps, 'sendMailbox'>;
    resolveTelephoneModel?: (agentId: string) => Promise<TelephoneModel | null> },
): McpClientsRuntime => ({
  ...(input.translation ? { translation: input.translation } : {}),
  trackingSettings: (actor, enabled) => outboxTrackingSettings(deps, actor, enabled),
  signatures: {
    company: createCompanySignatureService(deps, input.logger ?? console),
    addresses: createAddressSignatureService(deps),
    files: deps,
  },
  crm: createMcpCrmRuntime(deps),
  crmSuggestions: createCrmMessageSuggestionDeps(deps, input.logger ?? console),
  imports: {
    service: createCustomerImportDeps(deps, true),
    apps: readImportSourceApps(process.env),
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
  },
  records: createConversationRecordsReader(deps),
  tickets: createConversationTicketActions(deps, input.logger ?? console),
  readDraft: (actor, conversationId, approvalId) => {
    const authority = { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver }
    return approvalId
      ? readClientsDraftPreview(deps.prisma, actor, approvalId, conversationId, deps.fileService, authority)
      : readConversationClientsDraftPreview(deps.prisma, actor, conversationId, deps.fileService, authority)
  },
  prepareSender: prepareCommsSenderRequest(deps, input.logger ?? console),
  smsAuthority: { prisma: deps.prisma, uoaAssuranceResolver: deps.uoaAssuranceResolver },
  contacts: createContactServiceDeps({
    sourceAuthority: { humanAuthority: deps.humanAuthority, assuranceResolver: deps.uoaAssuranceResolver },
    personDisplays: deps.personDisplays,
    prisma: deps.prisma,
    encryptionKeyRing: deps.encryptionKeyRing,
    deepCrm: deepCrmConnectionFor(deps),
    embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
  }),
  newsletter: { ...createNewsletterRouteContext(deps, {}), secretStore: deps.mcpSecretStore },
  modelClient: deps.sharedModelClient ?? null,
  rateLimiter: deps.rateLimiter,
  outbox: { ...input.outboxTransport, emailDocumentLinks: createMcpEmailDocumentLinks(),
    publicAssetUrl: deps.config?.storage?.publicAssetUrl,
    buildChannelRealtimeScopes: deps.buildChannelRealtimeScopes, realtimeHub: deps.realtimeHub,
    uoaAssuranceResolver: deps.uoaAssuranceResolver, uoaIdentityDirectory: deps.uoaIdentityDirectory },
  outreach: createOutreachServices(deps, { sms: input.sms, logger: input.logger ?? console }),
  services: createCommsEndpointServiceAccess(deps),
  endpointAgents: createCommsEndpointAgentAccess(deps),
  channelManagement: { deps, meta: input.meta, sync: createChannelSync(deps) },
  whatsapp: input.whatsapp ?? null,
  send: {
    encryptionSecret: deps.encryptionKeyRing,
    fileService: deps.fileService,
    meta: input.meta ? { client: input.meta.client, humanAgentTag: false } : null,
    sms: input.sms,
    threadTokenSecret: deps.authSecret,
  },
  stages: input.stages,
  ...(input.lifecycle ? { lifecycle: input.lifecycle } : {}),
  numberAdministration: { deps, sms: input.sms, resolveTelephoneModel: input.resolveTelephoneModel },
})

export const CLIENTS_UNAVAILABLE = {
  code: 'CLIENTS_UNAVAILABLE',
  error: 'Clients is not available on this server.',
}

export const NOT_IN_CLIENTS = {
  code: 'NOT_IN_CLIENTS',
  error: 'This account is not a member of this team’s Clients, so there is nothing to show here.',
}

/** The team's Clients scope for this person, or null when they are not a live member of it. */
export const clientsScope = (prisma: PrismaClient, actor: AuthorizedActionContext) =>
  resolveCommsConversationScope(prisma, actor)

/** The newsletter's scope, as the newsletter routes read it: the selected team. */
export const newsletterScope = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  const scope = await clientsScope(prisma, actor)
  const teamId = scope?.teamIds[0]
  return scope && teamId ? { organizationId: scope.organizationId, teamId, userId: scope.actorUserId } : null
}

/**
 * A Clients refusal as a tool result: the code and words the inbox would
 * show, never an internal error string. Anything else is rethrown and
 * reported by the server as a logged failure.
 */
type ClientsRefusal = { code: string; error: string; details?: Record<string, unknown> }

export const clientsRefusal = (error: unknown): ClientsRefusal => {
  if (error instanceof MessageUploadError) return { code: error.code, error: error.message }
  if (error instanceof SignatureActionError) {
    return { code: error.code, error: error.message, ...(error.details ? { details: error.details } : {}) }
  }
  if (error instanceof QuotaExceededError) return { code: 'STORAGE_QUOTA_EXCEEDED', error: error.message }
  if (error instanceof FileTooLargeError) return { code: 'FILE_TOO_LARGE', error: error.message }
  if (error instanceof MailboxSignatureSettingsError) return { code: error.code, error: error.message }
  if (error instanceof CommsChannelError) {
    return { code: error.code, error: error.message, ...(error.details ? { details: error.details } : {}) }
  }
  if (error instanceof CommsMetaConnectionError) {
    return { code: error.code, error: error.message,
      ...(error.accounts.length ? { details: { accounts: error.accounts } } : {}) }
  }
  if (error instanceof SmsProviderError) {
    return { code: 'SMS_OPERATION_UNAVAILABLE', error: 'Phone number operation unavailable' }
  }
  if (error instanceof SmsDomainError || error instanceof UoaBillingError) {
    return { code: error.code, error: error.message }
  }
  if (error instanceof EmailMediaError) {
    return { code: error.code, error: error.message, details: { refusals: error.refusals } }
  }
  if (error instanceof OutboxError) {
    return { code: error.code, error: error.message, ...(error.details ? { details: error.details } : {}) }
  }
  if (error instanceof ContactActionError) {
    return { code: error.code, error: error.message, ...(error.details ? { details: error.details } : {}) }
  }
  if (error instanceof NewsletterError) {
    return { code: error.code, error: error.message, ...(error.details ? { details: error.details } : {}) }
  }
  if (
    error instanceof CommsReplyFailure
    || error instanceof CommsConversationChangeError
    || error instanceof CustomerImportError
    || error instanceof CrmSuggestionDecisionError
    || error instanceof PublicOriginConfigError
    || error instanceof CommsSenderRequestError
    || error instanceof CommsTicketError
    || error instanceof ClientsDraftPreviewError
    || error instanceof CommsMailboxReplyError
    || error instanceof CommsSmsSendFailure
    || error instanceof OutreachError
    || error instanceof EmailMediaError || error instanceof OutboxError || error instanceof SelectedTeamManagementError
    || error instanceof CommsTranslationError
    || error instanceof CommsEndpointServiceError
    || error instanceof CommsEndpointAgentError
  ) return { code: error.code, error: error.message }
  if (error instanceof OutreachForbiddenError) return { code: 'FORBIDDEN', error: error.message }
  if (error instanceof CommsSourceAuthorityError && error.status === 'denied') {
    return { code: 'NOT_FOUND', error: 'Channel or service not found' }
  }
  if (error instanceof CommsSourceAuthorityError || error instanceof PreparedUoaReadExpired
    || error instanceof UoaRosterUnavailableError
    || error instanceof Error && error.message === 'UOA_AUTHORIZATION_UNAVAILABLE') {
    return { code: 'AUTHORIZATION_UNAVAILABLE', error: 'Account authority must be refreshed. Try again.' }
  }
  if (error instanceof CrmRecordError) return { code: error.code, error: error.code }
  if (error instanceof CustomerProviderError) return { code: `CRM_${error.code}`, error: error.message }
  throw error
}

/** Run a Clients call, answering a named refusal as a result. */
export const clientsCall = async <T>(work: () => Promise<T>): Promise<T | ClientsRefusal> => {
  try {
    return await work()
  } catch (error) {
    return clientsRefusal(error)
  }
}
