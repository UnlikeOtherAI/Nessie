import { registerFinanceNativeRoutes } from './routes/finance-native.js'
import { registerFinanceCashRoutes } from './routes/finance-cash.js'
import { registerFinanceBooksRoutes } from './routes/finance-books.js'
import { registerFinanceDraftRoutes } from './routes/finance-drafts.js'
import { registerFinanceClientRoutes } from './routes/finance-clients.js'
import { registerLocalUserDirectoryRoute } from './routes/user-directory.js'
import { registerUserBySubjectRoute } from './routes/user-by-subject.js'
import { registerUoaDirectoryWebhook } from './routes/uoa-directory-webhook.js'
import { registerGoalRoutes } from './routes/goals.js'
import { registerSiteAgentPilotRoutes } from './routes/site-agent-pilot.js'
import { registerSiteAgentEmbedRoutes } from './routes/site-agent-embed.js'
import { registerSiteAgentScriptRoute } from './routes/site-agent-script.js'
import { registerPlatformSkillRoutes } from './routes/platform-skills.js'
import { registerAgentSkillRoutes } from './routes/agent-skills.js'
import { registerPlatformSkillImportRoutes } from './routes/platform-skill-import.js'
import { registerAppCurationRoutes } from './routes/apps-curation.js'
import { registerSystemToolFeedbackRoutes } from './routes/system-tool-feedback.js'
import { registerKelpieRoutes } from './routes/kelpie.js'
import { registerKelpieHousekeeping } from './services/kelpie-housekeeping.js'
import { createKelpieResumeHook } from '@nessie/worker/checkpoint-admission'
import { kelpieToolPolicyAllows, type KelpieTerminalHook } from '@nessie/runtime/kelpie'
import { registerAgentModelFundingRoutes } from './routes/agent-model-funding.js'
import { registerAgentConversationSuggestionRoutes } from './routes/agent-conversation-suggestions.js'
import { registerPlatformAnnouncementRoutes } from './routes/platform-announcements.js'
import type { FastifyInstance } from 'fastify'
import { registerActivityRoutes } from './routes/activity.js'
import { registerAgentCommunicationRoutes } from './routes/agent-communications.js'
import { registerAgentConversationRoutes } from './routes/agent-conversations.js'
import { registerAgentRoutes } from './routes/agents.js'
import { registerOutcomeJobRoutes } from './routes/outcome-jobs.js'
import { registerAgentsPinnedRoutes } from './routes/agents-pinned.js'
import { registerAgentTodoRoutes } from './routes/agent-todos.js'
import { createAgentMemoriesDeps, registerAgentMemoryRoutes } from './routes/agent-memories.js'
import { registerAlertRoutes } from './routes/alerts.js'
import { createAgentStoreDeps, registerAgentStoreRoutes } from './routes/agent-store.js'
import { registerAgentStorePublishRoutes } from './routes/agent-store-publish.js'
import { registerAgentStoreReviewRoutes } from './routes/agent-store-review.js'
import { registerAgentTemplateRoutes } from './routes/agent-templates.js'
import { registerRecruitRoutes } from './routes/recruits.js'
import { registerAgentPortraitRoutes } from './routes/agent-portrait-routes.js'
import { registerGitHubCiRoutes } from './routes/github-ci.js'
import { registerAppRoutes } from './routes/apps.js'
import { registerAppConnectionRequestRoutes } from './routes/app-connection-requests.js'
import { registerMandatoryActionsRoutes } from './routes/mandatory-actions.js'
import { registerAppsConnectRoutes } from './routes/apps-connect.js'
import { registerAppsRegistryRoutes } from './routes/apps-registry.js'
import { registerBrowserCloudRoutes } from './routes/browser-cloud.js'
import { registerBrowserCookieImportRoutes } from './routes/browser-cookie-imports.js'
import { registerScopedSettingsRoutes } from './routes/scoped-settings.js'
import { registerTeamCalendarRoutes } from './routes/team-calendar.js'
import { registerNessieCalendarRoutes } from './routes/nessie-calendars.js'
import { registerTeamCalendarMeetingRoutes } from './routes/team-calendar-meetings.js'
import { registerLocalInferenceRoutes } from './routes/local-inference.js'
import { registerAgentCardRoutes } from './routes/agent-cards.js'
import { registerApprovalRoutes } from './routes/approvals.js'
import { registerAuditLogRoutes } from './routes/audit-log.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerUoaRevocationRoutes } from './routes/uoa-revocations.js'
import { registerBillingRoutes } from './routes/billing.js'
import { registerBoardRoutes } from './routes/boards.js'
import { registerBoardWatcherRoutes } from './routes/board-watchers.js'
import { registerTaskFieldRoutes } from './routes/task-fields.js'
import { registerTaskAttachmentRoutes } from './routes/task-attachments.js'
import { registerTaskCommentRoutes } from './routes/task-comments.js'
import { registerTaskLabelRoutes } from './routes/task-labels.js'
import { registerTaskTypeRoutes } from './routes/task-types.js'
import { registerBoardSourceConnectionRoutes } from './routes/board-sources/connections.js'
import { registerBoardSourceRoutes } from './routes/board-sources/sources.js'
import { registerLinearBoardRoutes } from './routes/board-sources/linear-boards.js'
import { registerBoardSourceWebhookRoutes } from './routes/board-sources/webhooks.js'
import { registerCallRoutes } from './routes/calls.js'
import { registerCapabilityRoutes } from './routes/capabilities.js'
import { registerChannelRoutes } from './routes/channels.js'
import { registerCommsConnectionRoutes } from './routes/comms-connections.js'
import { registerCommsCrmRecordRoutes } from './routes/comms/crm-records.js'
import { registerCommsCustomerImportRoutes } from './routes/comms/customer-imports.js'
import { registerTableTransferRoutes } from './routes/tables/transfer.js'
import { readImportSourceApps, registerCommsImportSourceRoutes } from './routes/comms/import-sources.js'
import { registerCommsCustomerReadRoutes } from './routes/comms/customer-read.js'
import { commsLifecycleReaderFor, commsStagesReaderFor, registerCommsOverviewRoutes } from './routes/comms/overview.js'
import { registerCommsContactRoutes } from './routes/comms/contacts.js'
import { registerCommsContactAgentRoute } from './routes/comms/contact-agent.js'
import { createCommsTranslationActions } from './services/comms/translation-actions.js'
import { registerCommsTranslationRoutes } from './routes/comms/translation.js'
import { registerCommsConversationTicketRoutes } from './routes/comms/conversation-tickets.js'
import { registerCommsNewsletterRoutes } from './routes/comms/newsletter.js'
import { registerCommsOutboxRoutes } from './routes/comms/outbox.js'
import { registerTablesRoutes } from './routes/tables/index.js'
import { registerCommsOutreachRoutes } from './routes/comms/outreach.js'
import { registerNewsletterPublicRoutes } from './routes/newsletter-public.js'
import { registerNewsletterEmbedRoute } from './routes/newsletter-embed.js'
import { registerWebsiteChatPublicRoutes } from './routes/website-chat-public.js'
import { registerWebsiteChatScriptRoute } from './routes/website-chat-script.js'
import { registerSiteAgentRoutes } from './routes/site-agents.js'
import { registerCommsCustomerAuthorityRoutes } from './routes/comms/customer-authorities.js'
import { registerCustomerCommsEndpointRoutes } from './routes/customer-comms-endpoints.js'
import { registerCustomerCommsEndpointLifecycleRoutes } from './routes/customer-comms-endpoint-lifecycle.js'
import { registerClientsSmsRoutes } from './routes/comms/clients-sms.js'
import { registerWhatsAppConnectRoutes } from './routes/comms/whatsapp-connect.js'
import { registerCommsMetaConnectRoutes } from './routes/comms/meta-connect.js'
import { resolveCommsMetaRuntime } from './routes/comms/meta-runtime.js'
import { resolveCommsSmsRuntime } from './routes/comms/sms-runtime.js'
import { registerOutreachWhatsAppTemplateRoutes } from './routes/comms/outreach-templates-whatsapp.js'
import { resolveWhatsAppTemplateRuntime } from './services/comms/whatsapp-templates/aws-client.js'
import { createUoaSmsRuntime } from '@nessie/team-admin'
import type { CommsSmsRuntime } from './routes/comms/sms-runtime.js'
import { registerSmsAdministrationRoutes } from './routes/sms-administration.js'
import { registerCommsSmsWebhookRoutes } from './routes/comms-sms-webhooks.js'
import { registerPhoneCallWebhookRoutes } from './routes/phone-call-webhooks.js'
import { registerPhoneCallRoutes } from './routes/phone-calls.js'
import type { TelephoneModel } from './services/voice/telephony/phone-paid-admission.js'
import { resolveTelephoneModel as resolveSavedTelephoneModel } from
  './services/voice/telephony/telephone-model-choice.js'
import { registerPhoneMediaRoute } from './routes/phone-media.js'
import { registerTelephoneProfileRoutes } from './routes/telephone-profile.js'
import { registerCommsMetaWebhookRoutes } from './routes/comms-meta-webhooks.js'
import { registerCustomerCommsSenderRoutes } from './routes/customer-comms-senders.js'
import { registerCustomerCommsConversationRoutes } from './routes/customer-comms-conversations.js'
import { registerCustomerCommsAutomationRoutes } from './routes/customer-comms-automation.js'
import { registerCustomerCommsEndpointAgentRoutes } from './routes/customer-comms-endpoint-agents.js'
import { registerCustomerCommsEndpointServiceRoutes } from './routes/customer-comms-endpoint-services.js'
import { registerCustomerCommsWebsiteChatRoutes } from './routes/customer-comms-website-chat.js'
import { registerOutboxFollowupRoute } from './routes/comms/outbox-followup.js'
import { registerCustomerCommsReplyRoutes } from './routes/customer-comms-replies.js'
import { registerCustomerCommsDispositionRoutes } from './routes/customer-comms-dispositions.js'
import { registerCustomerCommsMessageRoutes } from './routes/customer-comms-messages.js'
import { registerCommsCrmMessageSuggestionRoutes } from './routes/comms/crm-message-suggestions.js'
import { registerCommsConversationServiceRequestRoutes } from './routes/comms/conversation-service-requests.js'
import { registerCommsConversationRecordRoutes } from './routes/comms/conversation-records.js'
import { registerAgentEmailDraftRoutes } from './routes/agent-email-draft.js'
import { registerTicketPublicationPreviewRoutes } from './routes/ticket-publication-preview.js'
import { registerAgentEmailInboundRoutes } from './routes/agent-email-inbound.js'
import { registerAgentMailFolderRoutes } from './routes/agent-mail-folders.js'
import { registerAgentMailboxRoutes } from './routes/agent-mailbox.js'
import { registerAgentEmailSubscriptionRoutes } from './routes/agent-email-subscription.js'
import { registerMailboxConnectionRoutes } from './routes/mailbox-connections.js'
import { registerAccountRoutes } from './routes/accounts.js'
import { registerEmailMediaRoutes } from './routes/email-media.js'
import { registerEmailSignatureRoutes } from './routes/email-signature.js'
import { registerAccessCheckRoutes } from './routes/access-check.js'
import { registerConnectedMailRoutes } from './routes/connected-mail.js'
import { registerModelSubscriptionRoutes } from './routes/model-subscriptions.js'
import { registerModelTierRoutes } from './routes/model-tiers.js'
import { registerModelTierPlanRoutes } from './routes/model-tier-plan.js'
import { registerModelResidencyRoutes } from './routes/model-residency-routes.js'
import { registerCustomThemeRoutes } from './routes/custom-themes.js'
import { registerGmailDraftRoutes } from './routes/gmail-drafts.js'
import { registerCommsWebhookRoutes } from './routes/comms-webhooks.js'
import { registerDashboardRoutes } from './routes/dashboards.js'
import { registerCommsNewsletterDesignerRoutes } from './routes/comms/newsletter-designer.js'
import { registerDesignerRoutes } from './routes/designer.js'
import { registerWebSearchRoutes } from './routes/web-search.js'
import { registerDeviceRoutes } from './routes/devices.js'
import { registerDisclosureGrantRoutes } from './routes/disclosure-grants.js'
import { registerEventRoutes } from './routes/events.js'
import { registerExecutionEnvironmentRoutes } from './routes/execution-environments.js'
import { registerExecutorRoutes } from './routes/executors.js'
import { createT3SessionGatewayIngress, registerT3SessionGateway } from './services/t3-session-gateway/index.js'
import { registerExecutorFolderSyncRoutes } from './routes/executor-folder-sync.js'
import { registerExternalAgentRoutes } from './routes/external-agent.js'
import { registerFavoriteRoutes } from './routes/favorites.js'
import { registerFeedbackRoutes } from './routes/feedback.js'
import { registerHealthRoutes } from './routes/health.js'
import { registerHomepageRegionRoutes } from './routes/homepage-region.js'
import { registerIntegrationRoutes } from './routes/integrations.js'
import { registerIterationRoutes } from './routes/iterations.js'
import { registerKnowledgeBaseRoutes } from './routes/knowledge-base.js'
import { registerKnowledgeAttachmentSaveRoutes } from './routes/knowledge-attachment-save.js'
import { registerKnowledgeBaseFileRoutes } from './routes/knowledge-base-files.js'
import { registerKnowledgeWorkbookPreviewRoutes } from './routes/knowledge-workbook-preview.js'
import { registerKnowledgeWorkbookProgressRoutes } from './routes/knowledge-workbook-progress.js'
import { registerKnowledgeArchiveRoutes } from './routes/knowledge-archives.js'
import { registerKnowledgeCommentRoutes } from './routes/knowledge-comments.js'
import { registerKnowledgeDocumentTriggerRoutes } from './routes/knowledge-document-triggers.js'
import { registerKnowledgeFinderRoutes } from './routes/knowledge-finder.js'
import { registerKnowledgeLibrarianRoutes } from './routes/knowledge-librarian.js'
import { registerKnowledgeLinkRoutes } from './routes/knowledge-links.js'
import { registerKnowledgeRecentPagesRoutes } from './routes/knowledge-recent-pages.js'
import { registerKnowledgeSharedWithMeRoutes } from './routes/knowledge-shared-with-me.js'
import { registerKnowledgeShareRoutes } from './routes/knowledge-shares.js'
import { registerKnowledgePublicLinkRoutes } from './routes/knowledge-public-links.js'
import { registerKnowledgeSpreadsheetRoutes } from './routes/knowledge-spreadsheets.js'
import { createSpreadsheetRouteContext } from './routes/knowledge-spreadsheets-context.js'
import { registerKnowledgeSummaryRoutes } from './routes/knowledge-summary.js'
import { registerKnowledgeTaskRoutes } from './routes/knowledge-tasks.js'
import { registerKnowledgeTransferRoutes } from './routes/knowledge-transfers.js'
import { registerLedgerRoutes } from './routes/ledger.js'
import { registerMailboxRoutes } from './routes/mailbox.js'
import { registerMeetingLinkRoutes } from './routes/meeting-links.js'
import { registerOrganizationOwnershipRoutes } from './routes/organization-ownership.js'
import { registerOrganizationMembersRoutes } from './routes/organization-members.js'
import { registerPeopleRoutes } from './routes/people.js'
import { registerMemberSupervisionRoutes } from './routes/member-supervision.js'
import { registerSafeguardingRoutes } from './routes/safeguarding.js'
import { registerMemberGuidanceRoutes } from './routes/member-guidance.js'
import { registerMemberAgentHoursRoutes } from './routes/member-agent-hours.js'
import { registerAdminOverviewRoutes } from './routes/admin-overview.js'
import { registerAutomaticMembershipRoutes } from './routes/automatic-membership.js'
import { registerOrganizationRoutes } from './routes/organizations.js'
import { registerPlanRoutes } from './routes/plans.js'
import { registerPolicyRoutes } from './routes/policy.js'
import { registerPresenceRoutes } from './routes/presence.js'
import { registerProfileAvatarRoutes } from './routes/profile-avatar.js'
import { registerProjectRoutes } from './routes/projects.js'
import { registerResourceLockRoutes } from './routes/resource-locks.js'
import { registerRunSteeringRoutes } from './routes/run-steering.js'
import { registerRunRoutes } from './routes/runs.js'
import { registerSearchRoutes } from './routes/search.js'
import { registerSecretRoutes } from './routes/secrets.js'
import { registerStatusRoutes } from './routes/statuses.js'
import { registerTaskGroupingRoutes } from './routes/task-grouping.js'
import { registerTaskRoutes } from './routes/tasks.js'
import { registerTaskChecklistRoutes } from './routes/task-checklists.js'
import { registerTicketWorkRoutes } from './routes/ticket-work.js'
import { registerTeamRoutes } from './routes/teams.js'
import { registerThoughtRoutes } from './routes/thoughts.js'
import { registerThreadRoutes } from './routes/threads.js'
import { registerToolRoutes } from './routes/tools.js'
import { registerMcpAgentRoutes } from './routes/mcp-agent-routes.js'
import { registerMcpEndpointRoutes } from './routes/mcp-endpoint.js'
import { registerMcpDiscoveryRoutes } from './routes/mcp-discovery.js'
import { createMcpClientsRuntime } from './mcp/clients-runtime.js'
import { registerWellKnownMcpResourceRoutes } from './routes/well-known-mcp-resource.js'
import { registerTriggerRoutes } from './routes/triggers.js'
import { registerTriggerMachineAccessRoutes } from './routes/trigger-machine-access.js'
import { registerStandingPolicyViewRoutes } from './routes/standing-policy-views.js'
import type { RouteDeps } from './routes/types.js'
import { registerUploadRoutes } from './routes/uploads.js'
import { registerUserRoutes } from './routes/users.js'
import { registerWebPushRoutes } from './routes/web-push.js'
import { registerVoiceRoutes } from './routes/voice.js'
import { registerWellKnownOAuthClientRoutes } from './routes/well-known-oauth-client.js'
import { registerWorkflowRoutes } from './routes/workflows.js'
import { registerTaskSetRoutes } from './routes/task-sets.js'
import { registerTeamAvatarRoutes } from './routes/team-avatar.js'
import { registerTeamInvitationAcceptanceRoute } from './routes/team-invitations.js'
import { registerTeamMembersRoutes } from './routes/team-members.js'
import { registerTeamProvisioningRoutes } from './routes/team-provisioning.js'
import {
  buildDashboardEgressPolicy,
  createDashboardCredentialStore,
} from './services/dashboard-runtime.js'
export const registerApiRoutes = (
  app: FastifyInstance, deps: RouteDeps, overrides: { smsRuntime?: CommsSmsRuntime | null
    outboxTransport?: Parameters<typeof registerCommsOutboxRoutes>[3]
    resolveTelephoneModel?: (agentId: string) => Promise<TelephoneModel | null> } = {},
): void => {
  // Dashboard HTTP and dashboard secret-card presses need the same namespaced
  // credential store. Construct it once so both routes preserve the exact same
  // write-only boundary.
  const dashboardCredentials = createDashboardCredentialStore(
    deps.prisma,
    deps.encryptionKeyRing,
  )

  registerHealthRoutes(app, deps)
  registerSiteAgentPilotRoutes(app, deps)
  registerSiteAgentEmbedRoutes(app, deps)
  registerSiteAgentScriptRoute(app)
  registerHomepageRegionRoutes(app, deps.landingOrigins)
  registerAuthRoutes(app, deps)
  registerChannelRoutes(app, deps)
  registerCallRoutes(app, deps)
  registerAgentRoutes(app, deps)
  registerAgentsPinnedRoutes(app, deps)
  registerAgentConversationRoutes(app, deps)
  registerAgentCommunicationRoutes(app, deps)
  registerAgentConversationSuggestionRoutes(app, deps)
  registerAgentTodoRoutes(app, deps)
  const memories = createAgentMemoriesDeps(deps)
  registerAgentMemoryRoutes(app, { ...deps, memories })
  registerTriggerRoutes(app, deps)
  registerTriggerMachineAccessRoutes(app, deps)
  registerStandingPolicyViewRoutes(app, deps)
  registerMcpAgentRoutes(app, deps)
  // One spreadsheet service per process: the model cache and the presence
  // budget are its closure state, and the page routes' restore branch, the
  // spreadsheet routes, the live lane, folder sync's renditions and the MCP
  // endpoint all read the same cache. Built here rather than beside the knowledge routes because the MCP
  // endpoint registers first and needs the same instance.
  const spreadsheetContext = createSpreadsheetRouteContext(deps)
  registerWellKnownMcpResourceRoutes(app, deps)
  registerMcpDiscoveryRoutes(app, deps)
  registerPlanRoutes(app, deps)
  registerWorkflowRoutes(app, deps)
  registerTaskSetRoutes(app, deps)
  registerExecutionEnvironmentRoutes(app, deps)
  registerDisclosureGrantRoutes(app, deps)
  registerExecutorRoutes(app, deps, spreadsheetContext)
  registerT3SessionGateway(app, createT3SessionGatewayIngress(deps))
  registerExecutorFolderSyncRoutes(app, deps)
  registerBrowserCookieImportRoutes(app, deps)
  registerMailboxRoutes(app, deps)
  registerMeetingLinkRoutes(app, deps)
  registerResourceLockRoutes(app, deps)
  registerRunRoutes(app, deps)
  registerRunSteeringRoutes(app, deps)
  registerToolRoutes(app, deps)
  registerUploadRoutes(app, deps)
  registerDeviceRoutes(app, deps)
  registerWebPushRoutes(app, deps)
  registerCommsConnectionRoutes(app, deps)
  registerCommsCustomerAuthorityRoutes(app, deps)
  registerCommsCustomerReadRoutes(app, deps)
  registerCommsCrmRecordRoutes(app, deps)
  registerFinanceClientRoutes(app, deps)
  registerFinanceDraftRoutes(app, deps)
  registerFinanceBooksRoutes(app, deps)
  registerFinanceNativeRoutes(app, deps)
  registerFinanceCashRoutes(app, deps)
  registerCommsCustomerImportRoutes(app, deps)
  registerTableTransferRoutes(app, deps)
  registerCommsImportSourceRoutes(app, deps, { apps: readImportSourceApps(process.env) })
  registerCommsContactRoutes(app, deps)
  registerCommsContactAgentRoute(app, deps)
  const translation = createCommsTranslationActions(deps, app.log)
  registerCommsTranslationRoutes(app, deps, translation)
  registerCommsConversationTicketRoutes(app, deps)
  registerCommsNewsletterRoutes(app, deps)
  registerNewsletterPublicRoutes(app, deps)
  registerNewsletterEmbedRoute(app)
  registerWebsiteChatPublicRoutes(app, { ...deps, modelConfig: deps.config.model })
  // The website chat's script: a missing build fails the start here, never a 404 on a website.
  registerWebsiteChatScriptRoute(app)
  registerSiteAgentRoutes(app, deps)
  // Facebook and Instagram in Clients: the Meta app is read once, here, and its
  // one Graph client is shared by every route that talks to Meta.
  const commsMeta = resolveCommsMetaRuntime(process.env, {
    warn: (message) => app.log.warn(message),
  })
  const smsBillingRecovery = createUoaSmsRuntime()
  const commsSms = overrides.smsRuntime !== undefined ? overrides.smsRuntime : resolveCommsSmsRuntime({
    prisma: deps.prisma, env: process.env,
    attachNumberBilling: smsBillingRecovery?.attachNumber,
    endNumberBilling: smsBillingRecovery?.endNumber,
    cancelNumberPayment: smsBillingRecovery
      ? (resourceId) => smsBillingRecovery.cancelNumber(resourceId, 'acquisition_unavailable')
      : undefined,
    warn: (message) => app.log.warn(message) })
  registerSmsAdministrationRoutes(app, deps, commsSms)
  registerCommsSmsWebhookRoutes(app, deps, commsSms)
  // Outreach prices a batch's texts through the SMS runtime above.
  registerCommsOutreachRoutes(app, deps, commsSms)
  registerCommsOutboxRoutes(app, deps, commsSms, overrides.outboxTransport)
  registerTablesRoutes(app, deps)
  const resolveTelephoneModel = overrides.resolveTelephoneModel
    ?? ((agentId: string) => resolveSavedTelephoneModel(deps.prisma, agentId))
  registerPhoneCallRoutes(app, deps, commsSms, resolveTelephoneModel)
  registerPhoneCallWebhookRoutes(app, deps, commsSms, null, resolveTelephoneModel)
  registerPhoneMediaRoute(app, deps, commsSms)
  registerTelephoneProfileRoutes(app, deps, commsSms)
  registerCustomerCommsEndpointRoutes(app, deps)
  const commsLifecycle = commsLifecycleReaderFor(deps)
  const commsStages = commsStagesReaderFor(deps)
  registerCommsOverviewRoutes(app, deps, commsLifecycle, commsStages)
  registerCustomerCommsEndpointLifecycleRoutes(app, deps, commsMeta)
  registerCustomerCommsSenderRoutes(app, deps)
  registerCustomerCommsConversationRoutes(app, deps, commsMeta, { stages: commsStages })
  registerCustomerCommsAutomationRoutes(app, deps)
  registerCustomerCommsEndpointAgentRoutes(app, deps)
  registerCustomerCommsEndpointServiceRoutes(app, deps)
  registerCustomerCommsWebsiteChatRoutes(app, deps)
  registerOutboxFollowupRoute(app, deps)
  registerCustomerCommsReplyRoutes(app, deps, commsMeta, commsSms, overrides.outboxTransport)
  const whatsappTemplates = resolveWhatsAppTemplateRuntime(process.env,
    { warn: (message) => app.log.warn(message) })
  // After the Clients runtimes, which its Clients tools share with the routes above.
  registerMcpEndpointRoutes(app, deps, spreadsheetContext,
    createMcpClientsRuntime(deps, { meta: commsMeta, sms: commsSms, stages: commsStages,
      lifecycle: commsLifecycle,
      logger: app.log, translation, whatsapp: whatsappTemplates, outboxTransport: overrides.outboxTransport,
      resolveTelephoneModel }))
  registerCommsMetaConnectRoutes(app, deps, commsMeta)
  registerClientsSmsRoutes(app, deps)
  registerWhatsAppConnectRoutes(app, deps, commsMeta)
  // WhatsApp template approval: the AWS End User Messaging Social client is read once, here.
  registerOutreachWhatsAppTemplateRoutes(app, deps, whatsappTemplates)
  registerCustomerCommsDispositionRoutes(app, deps)
  registerCustomerCommsMessageRoutes(app, deps)
  registerCommsCrmMessageSuggestionRoutes(app, deps)
  registerCommsConversationServiceRequestRoutes(app, deps)
  registerCommsConversationRecordRoutes(app, deps)
  registerModelSubscriptionRoutes(app, deps)
  registerAgentModelFundingRoutes(app, deps)
  registerGmailDraftRoutes(app, deps)
  registerCommsWebhookRoutes(app, deps)
  registerCommsMetaWebhookRoutes(app, deps, commsMeta)
  registerAgentEmailInboundRoutes(app, deps)
  registerAgentEmailDraftRoutes(app, deps)
  registerTicketPublicationPreviewRoutes(app, deps)
  registerAgentMailboxRoutes(app, deps)
  registerAgentEmailSubscriptionRoutes(app, deps)
  registerAgentMailFolderRoutes(app, deps)
  registerMailboxConnectionRoutes(app, deps)
  registerAccountRoutes(app, deps)
  registerEmailSignatureRoutes(app, deps)
  registerEmailMediaRoutes(app, deps)
  const resumeKelpie: KelpieTerminalHook = createKelpieResumeHook(deps.prisma, { humanAuthority: deps.humanAuthority })
  registerKelpieRoutes(app, deps, resumeKelpie, kelpieToolPolicyAllows)
  registerKelpieHousekeeping(app, deps, resumeKelpie)
  registerAccessCheckRoutes(app, deps)
  registerConnectedMailRoutes(app, deps)
  registerCapabilityRoutes(app, deps)
  registerUserRoutes(app, deps)
  registerStatusRoutes(app, deps)
  registerPresenceRoutes(app, deps)
  registerFavoriteRoutes(app, deps)
  registerDashboardRoutes(app, {
    ...deps,
    // Nessie's own origins are denied as dashboard sources: the SSRF guard
    // stops private addresses, but a plain HTTPS call to our own REST surface
    // would carry a source credential instead of the viewer's session.
    egressPolicy: buildDashboardEgressPolicy({
      apiPublicUrl: deps.config.api.publicUrl ?? null,
    }),
    credentials: dashboardCredentials,
  })
  registerAlertRoutes(app, deps)
  registerOrganizationRoutes(app, deps)
  registerOrganizationMembersRoutes(app, deps)
  registerOrganizationOwnershipRoutes(app, deps)
  registerUoaDirectoryWebhook(app, deps)
  registerUserBySubjectRoute(app, deps)
  registerLocalUserDirectoryRoute(app, deps)
  registerPeopleRoutes(app, deps)
  registerMemberSupervisionRoutes(app, { ...deps, memories })
  registerSafeguardingRoutes(app, deps)
  registerMemberGuidanceRoutes(app, deps)
  registerMemberAgentHoursRoutes(app, deps)
  registerAdminOverviewRoutes(app, deps)
  registerAutomaticMembershipRoutes(app, deps)
  registerTeamAvatarRoutes(app, deps)
  registerProfileAvatarRoutes(app, deps)
  registerTeamMembersRoutes(app, deps)
  registerTeamProvisioningRoutes(app, deps)
  registerTeamInvitationAcceptanceRoute(app, deps)
  registerFeedbackRoutes(app, deps)
  registerPlatformAnnouncementRoutes(app, deps)
  registerAppRoutes(app, deps)
  registerGitHubCiRoutes(app, deps)
  // The Agent Store: its services' dependencies on the API, wired once.
  const agentStore = createAgentStoreDeps(deps)
  registerAgentStoreRoutes(app, deps, agentStore)
  registerAgentStorePublishRoutes(app, deps, agentStore)
  registerAgentStoreReviewRoutes(app, deps, agentStore)
  registerRecruitRoutes(app, deps)
  registerAgentTemplateRoutes(app, deps, agentStore)
  registerAgentPortraitRoutes(app, deps)
  registerSystemToolFeedbackRoutes(app, deps)
  registerAppConnectionRequestRoutes(app, deps)
  registerAppsRegistryRoutes(app, deps)
  registerAppsConnectRoutes(app, deps)
  registerMandatoryActionsRoutes(app, deps)
  registerWellKnownOAuthClientRoutes(app, deps)
  registerIntegrationRoutes(app, deps)
  registerExternalAgentRoutes(app, deps)
  registerProjectRoutes(app, deps)
  registerBoardRoutes(app, deps)
  registerBoardWatcherRoutes(app, deps)
  registerTaskFieldRoutes(app, deps)
  registerTaskLabelRoutes(app, deps)
  registerTaskTypeRoutes(app, deps)
  registerTaskCommentRoutes(app, deps)
  registerTaskAttachmentRoutes(app, deps)
  registerBoardSourceConnectionRoutes(app, deps)
  registerBoardSourceRoutes(app, deps)
  registerLinearBoardRoutes(app, deps)
  registerBoardSourceWebhookRoutes(app, deps)
  registerIterationRoutes(app, deps)
  registerTeamRoutes(app, deps)
  registerEventRoutes(app, deps)
  registerThreadRoutes(app, deps)
  registerGoalRoutes(app, deps)
  registerOutcomeJobRoutes(app, deps)
  registerSearchRoutes(app, deps)
  registerSecretRoutes(app, deps)
  registerActivityRoutes(app, deps)
  registerThoughtRoutes(app, deps)
  registerDesignerRoutes(app, deps)
  registerCommsNewsletterDesignerRoutes(app, deps)
  registerWebSearchRoutes(app, deps)
  registerAuditLogRoutes(app, deps)
  registerPolicyRoutes(app, deps)
  registerApprovalRoutes(app, deps)
  registerAgentCardRoutes(app, { ...deps, dashboardCredentials })
  registerBrowserCloudRoutes(app, { ...deps, dashboardCredentials })
  registerScopedSettingsRoutes(app, deps)
  registerTeamCalendarRoutes(app, deps)
  registerTeamCalendarMeetingRoutes(app, deps)
  registerNessieCalendarRoutes(app, deps)
  registerModelTierRoutes(app, deps)
  registerModelTierPlanRoutes(app, deps)
  registerModelResidencyRoutes(app, deps)
  registerPlatformSkillRoutes(app, deps)
  registerAgentSkillRoutes(app, deps)
  registerPlatformSkillImportRoutes(app, deps)
  registerAppCurationRoutes(app, deps)
  registerCustomThemeRoutes(app, deps)
  registerLocalInferenceRoutes(app, deps)
  registerKnowledgeBaseRoutes(app, deps, spreadsheetContext)
  registerKnowledgeAttachmentSaveRoutes(app, deps)
  registerKnowledgeBaseFileRoutes(app, deps)
  registerKnowledgeWorkbookPreviewRoutes(app, deps)
  registerKnowledgeWorkbookProgressRoutes(app, deps)
  registerKnowledgeArchiveRoutes(app, deps)
  registerKnowledgeCommentRoutes(app, deps)
  registerKnowledgeDocumentTriggerRoutes(app, deps)
  registerKnowledgeFinderRoutes(app, deps)
  registerKnowledgeLibrarianRoutes(app, deps)
  registerKnowledgeLinkRoutes(app, deps)
  registerKnowledgeRecentPagesRoutes(app, deps)
  registerKnowledgeSharedWithMeRoutes(app, deps)
  registerKnowledgeShareRoutes(app, deps)
  registerKnowledgePublicLinkRoutes(app, deps)
  registerKnowledgeSpreadsheetRoutes(app, deps, spreadsheetContext)
  registerKnowledgeSummaryRoutes(app, deps)
  registerKnowledgeTaskRoutes(app, deps, spreadsheetContext)
  registerKnowledgeTransferRoutes(app, deps)
  registerTaskRoutes(app, deps)
  registerTaskGroupingRoutes(app, deps)
  registerTaskChecklistRoutes(app, deps)
  registerTicketWorkRoutes(app, deps)
  registerBillingRoutes(app, deps)
  registerUoaRevocationRoutes(app, deps)
  registerLedgerRoutes(app, deps)
  registerVoiceRoutes(app, deps)
}
