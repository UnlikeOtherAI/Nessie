import { registerAgentEmailDraftRoutes } from '../../routes/agent-email-draft.js'
import { registerAgentEmailInboundRoutes } from '../../routes/agent-email-inbound.js'
import { registerAgentEmailSubscriptionRoutes } from '../../routes/agent-email-subscription.js'
import { registerAgentMailFolderRoutes } from '../../routes/agent-mail-folders.js'
import { registerAgentMailboxRoutes } from '../../routes/agent-mailbox.js'
import { registerCommsConnectionRoutes } from '../../routes/comms-connections.js'
import { registerCommsMetaWebhookRoutes } from '../../routes/comms-meta-webhooks.js'
import { registerCommsSmsWebhookRoutes } from '../../routes/comms-sms-webhooks.js'
import { registerCommsWebhookRoutes } from '../../routes/comms-webhooks.js'
import { registerAppleBusiness } from '../../routes/comms/apple-business.js'
import { registerClientsSmsRoutes } from '../../routes/comms/clients-sms.js'
import { registerCommsContactAgentRoute } from '../../routes/comms/contact-agent.js'
import { registerCommsContactRoutes } from '../../routes/comms/contacts.js'
import { registerCommsConversationRecordRoutes } from '../../routes/comms/conversation-records.js'
import { registerCommsConversationServiceRequestRoutes } from '../../routes/comms/conversation-service-requests.js'
import { registerCommsConversationTicketRoutes } from '../../routes/comms/conversation-tickets.js'
import { registerCommsCrmMessageSuggestionRoutes } from '../../routes/comms/crm-message-suggestions.js'
import { registerCommsCrmRecordRoutes } from '../../routes/comms/crm-records.js'
import { registerCommsCustomerAuthorityRoutes } from '../../routes/comms/customer-authorities.js'
import { registerCommsCustomerImportRoutes } from '../../routes/comms/customer-imports.js'
import { registerCommsCustomerReadRoutes } from '../../routes/comms/customer-read.js'
import { readImportSourceApps, registerCommsImportSourceRoutes } from '../../routes/comms/import-sources.js'
import { registerCommsMetaConnectRoutes } from '../../routes/comms/meta-connect.js'
import { registerCommsNewsletterDesignerRoutes } from '../../routes/comms/newsletter-designer.js'
import { registerCommsNewsletterRoutes } from '../../routes/comms/newsletter.js'
import { registerOutboxFollowupRoute } from '../../routes/comms/outbox-followup.js'
import { registerCommsOutboxRoutes } from '../../routes/comms/outbox.js'
import { registerOutreachWhatsAppTemplateRoutes } from '../../routes/comms/outreach-templates-whatsapp.js'
import { registerCommsOutreachRoutes } from '../../routes/comms/outreach.js'
import { registerCommsOverviewRoutes } from '../../routes/comms/overview.js'
import { registerCommsTranslationRoutes } from '../../routes/comms/translation.js'
import { registerWhatsAppConnectRoutes } from '../../routes/comms/whatsapp-connect.js'
import { registerConnectedMailRoutes } from '../../routes/connected-mail.js'
import { registerCustomerCommsAutomationRoutes } from '../../routes/customer-comms-automation.js'
import { registerCustomerCommsConversationRoutes } from '../../routes/customer-comms-conversations.js'
import { registerCustomerCommsDispositionRoutes } from '../../routes/customer-comms-dispositions.js'
import { registerCustomerCommsEndpointAgentRoutes } from '../../routes/customer-comms-endpoint-agents.js'
import { registerCustomerCommsEndpointLifecycleRoutes } from '../../routes/customer-comms-endpoint-lifecycle.js'
import { registerCustomerCommsEndpointServiceRoutes } from '../../routes/customer-comms-endpoint-services.js'
import { registerCustomerCommsEndpointRoutes } from '../../routes/customer-comms-endpoints.js'
import { registerCustomerCommsMessageRoutes } from '../../routes/customer-comms-messages.js'
import { registerCustomerCommsReplyRoutes } from '../../routes/customer-comms-replies.js'
import { registerCustomerCommsSenderRoutes } from '../../routes/customer-comms-senders.js'
import { registerCustomerCommsWebsiteChatRoutes } from '../../routes/customer-comms-website-chat.js'
import { registerEmailMediaRoutes } from '../../routes/email-media.js'
import { registerEmailSignatureRoutes } from '../../routes/email-signature.js'
import { registerGmailDraftRoutes } from '../../routes/gmail-drafts.js'
import { registerMailboxConnectionRoutes } from '../../routes/mailbox-connections.js'
import { registerMailboxRoutes } from '../../routes/mailbox.js'
import { registerCalendarScheduleRoutes } from '../../routes/calendar-schedule.js'
import { registerNessieCalendarRoutes } from '../../routes/nessie-calendars.js'
import { registerNewsletterEmbedRoute } from '../../routes/newsletter-embed.js'
import { registerNewsletterPublicRoutes } from '../../routes/newsletter-public.js'
import { registerPhoneCallWebhookRoutes } from '../../routes/phone-call-webhooks.js'
import { registerPhoneCallRoutes } from '../../routes/phone-calls.js'
import { registerPhoneMediaRoute } from '../../routes/phone-media.js'
import { registerSiteAgentEmbedRoutes } from '../../routes/site-agent-embed.js'
import { registerSiteAgentPilotRoutes } from '../../routes/site-agent-pilot.js'
import { registerSiteAgentScriptRoute } from '../../routes/site-agent-script.js'
import { registerSiteAgentRoutes } from '../../routes/site-agents.js'
import { registerSmsAdministrationRoutes } from '../../routes/sms-administration.js'
import { registerTeamCalendarMeetingRoutes } from '../../routes/team-calendar-meetings.js'
import { registerTeamCalendarRoutes } from '../../routes/team-calendar.js'
import { registerTelephoneProfileRoutes } from '../../routes/telephone-profile.js'
import { registerWebsiteChatPublicRoutes } from '../../routes/website-chat-public.js'
import { registerWebsiteChatScriptRoute } from '../../routes/website-chat-script.js'
import { registerCityDatabase } from '../../services/comms/public-forms/city-database.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps' | 'clients'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps, clients } = context
  const { translation, commsMeta, commsSms, resolveTelephoneModel, commsLifecycle, commsStages,
    whatsappTemplates, mcpClients, outboxTransport } = clients
  registerSiteAgentPilotRoutes(app, deps)
  registerSiteAgentEmbedRoutes(app, deps)
  registerSiteAgentScriptRoute(app)
  registerMailboxRoutes(app, deps)
  registerCommsConnectionRoutes(app, deps)
  registerCommsCustomerAuthorityRoutes(app, deps)
  registerCommsCustomerReadRoutes(app, deps)
  registerCommsCrmRecordRoutes(app, deps)
  registerCommsCustomerImportRoutes(app, deps)
  registerCommsImportSourceRoutes(app, deps, { apps: readImportSourceApps(process.env) })
  registerCommsContactRoutes(app, deps)
  registerCommsTranslationRoutes(app, deps, translation)
  registerCommsConversationTicketRoutes(app, deps)
  registerCommsNewsletterRoutes(app, deps)
  registerNewsletterPublicRoutes(app, deps, { locate: registerCityDatabase(app, deps.prisma).locate })
  registerNewsletterEmbedRoute(app)
  registerWebsiteChatPublicRoutes(app, { ...deps, modelConfig: deps.config.model })
  registerWebsiteChatScriptRoute(app)
  registerSiteAgentRoutes(app, deps)
  registerSmsAdministrationRoutes(app, deps, commsSms)
  registerCommsSmsWebhookRoutes(app, deps, commsSms)
  registerCommsOutreachRoutes(app, deps, commsSms)
  registerCommsOutboxRoutes(app, deps, commsSms, outboxTransport)
  registerPhoneCallRoutes(app, deps, commsSms, resolveTelephoneModel)
  registerPhoneCallWebhookRoutes(app, deps, commsSms, null, resolveTelephoneModel)
  registerPhoneMediaRoute(app, deps, commsSms)
  registerTelephoneProfileRoutes(app, deps, commsSms)
  registerCustomerCommsEndpointRoutes(app, deps)
  registerCommsOverviewRoutes(app, deps, commsLifecycle, commsStages)
  registerCustomerCommsEndpointLifecycleRoutes(app, deps, commsMeta)
  registerCustomerCommsSenderRoutes(app, deps)
  registerCustomerCommsConversationRoutes(app, deps, commsMeta, { stages: commsStages })
  registerCustomerCommsAutomationRoutes(app, deps)
  registerCustomerCommsEndpointAgentRoutes(app, deps)
  registerCustomerCommsEndpointServiceRoutes(app, deps)
  registerCustomerCommsWebsiteChatRoutes(app, deps)
  registerOutboxFollowupRoute(app, deps)
  registerCustomerCommsReplyRoutes(app, deps, commsMeta, commsSms, outboxTransport)
  registerCommsContactAgentRoute(app, deps, mcpClients)
  registerCommsMetaConnectRoutes(app, deps, commsMeta)
  registerClientsSmsRoutes(app, deps)
  registerAppleBusiness(app, deps)
  registerWhatsAppConnectRoutes(app, deps, commsMeta)
  registerOutreachWhatsAppTemplateRoutes(app, deps, whatsappTemplates)
  registerCustomerCommsDispositionRoutes(app, deps)
  registerCustomerCommsMessageRoutes(app, deps)
  registerCommsCrmMessageSuggestionRoutes(app, deps)
  registerCommsConversationServiceRequestRoutes(app, deps)
  registerCommsConversationRecordRoutes(app, deps)
  registerGmailDraftRoutes(app, deps)
  registerCommsWebhookRoutes(app, deps)
  registerCommsMetaWebhookRoutes(app, deps, commsMeta)
  registerAgentEmailInboundRoutes(app, deps)
  registerAgentEmailDraftRoutes(app, deps)
  registerAgentMailboxRoutes(app, deps)
  registerAgentEmailSubscriptionRoutes(app, deps)
  registerAgentMailFolderRoutes(app, deps)
  registerMailboxConnectionRoutes(app, deps)
  registerEmailSignatureRoutes(app, deps)
  registerEmailMediaRoutes(app, deps)
  registerConnectedMailRoutes(app, deps)
  registerCommsNewsletterDesignerRoutes(app, deps)
  registerTeamCalendarRoutes(app, deps)
  registerTeamCalendarMeetingRoutes(app, deps)
  registerNessieCalendarRoutes(app, deps)
  registerCalendarScheduleRoutes(app, deps)
}
