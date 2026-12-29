import { computersSkill } from './skills/computers.js'
import { devWorkSkill } from './skills/dev-work.js'
import { computerTools } from './tools/computers.js'
import { devWorkTools } from './tools/dev-work.js'
import type { ConfigurableTeamSection } from '@nessie/schemas'
import type { T3CatalogToolServices } from '@nessie/executor-manage'
import type { CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'

import { pilotWorkflows, type SkillEvalArm } from './skill-eval.js'
import type { McpToolDefinition } from './tool-context.js'
import { approvalsSkill } from './skills/approvals.js'
import { approvalTools } from './tools/approvals.js'
import { agentsSkill } from './skills/agents.js'
import { calendarSkill } from './skills/calendar.js'
import { channelsInboxSkill } from './skills/channels-inbox.js'
import { clientsChannelsSkill } from './skills/clients-channels.js'
import { clientsContactsSkill } from './skills/clients-contacts.js'
import { clientsCrmSkill } from './skills/clients-crm.js'
import { clientsFollowupsSkill } from './skills/clients-followups.js'
import { clientsFormsSkill } from './skills/clients-forms.js'
import { clientsImportsSkill } from './skills/clients-imports.js'
import { clientsInboxSkill } from './skills/clients-inbox.js'
import { clientsNewslettersSkill } from './skills/clients-newsletters.js'
import { clientsOutboxSkill } from './skills/clients-outbox.js'
import { clientsOutreachSkill } from './skills/clients-outreach.js'
import { clientsPhoneSkill } from './skills/clients-phone.js'
import { clientsSignaturesSkill } from './skills/clients-signatures.js'
import { buildsSkill } from './skills/builds.js'
import { workflowV2Tools } from './tools/workflow-v2.js'
import { devThreadOrganizeTools } from './tools/dev-thread-organize.js'
import { devBuildTools } from './tools/dev-builds.js'
import { devModelPreferencesTools } from './tools/dev-model-preferences.js'
import { projectCorrectionTools } from './tools/project-corrections.js'
import { projectAutonomousDriveTools } from './tools/project-autonomous-drive.js'
import { projectQualityReadinessTools } from './tools/project-quality-readiness.js'
import { retroTraceTools } from './tools/retro-traces.js'
import { codeReviewsSkill } from './skills/code-reviews.js'
import { codingSessionsSkill } from './skills/coding-sessions.js'
import { documentsSkill } from './skills/documents.js'
import { financeBillingSkill } from './skills/finance-billing.js'
import { financeCashSkill } from './skills/finance-cash.js'
import { financeLedgerSkill } from './skills/finance-ledger.js'
import { financePayablesSkill } from './skills/finance-payables.js'
import { financeReportsSkill } from './skills/finance-reports.js'
import { mailSkill } from './skills/mail.js'
import { projectsSkill } from './skills/projects.js'
import type { DomainId, SectionId, SectionSkill } from './skills/skill.js'
import { spreadsheetsSkill } from './skills/spreadsheets.js'
import { tablesSkill } from './skills/tables.js'
import { teamSkill } from './skills/team.js'
import { websiteSkill } from './skills/website.js'
import { agentAccessTools } from './tools/agent-access.js'
import { agentSettingsTools } from './tools/agent-settings.js'
import { agentTelephoneVoiceTools } from './tools/agent-telephone-voice.js'
import { agentTemplateTools } from './tools/agent-templates.js'
import { agentTriggerTools } from './tools/agent-triggers.js'
import { agentTools } from './tools/agents.js'
import { deleteTicketTool } from './tools/task-delete.js'
import { boardTools } from './tools/boards.js'
import { boardCreateTool } from './tools/board-create.js'
import { calendarTools } from './tools/calendar.js'
import { channelMembershipTools } from './tools/channel-membership.js'
import { channelSearchTools } from './tools/channel-search.js'
import { channelsInboxTools } from './tools/channels-inbox.js'
import { liveProgressTools } from './tools/live-progress.js'
import { clientsChannelAccessTools } from './tools/clients-channel-access.js'
import { clientsChannelAgentTools } from './tools/clients-channel-agents.js'
import { clientsChannelTools } from './tools/clients-channels.js'
import { clientsContactFormAdminTools } from './tools/clients-contact-form-admin.js'
import { clientsContactTools } from './tools/clients-contacts.js'
import { clientsConversationActionTools } from './tools/clients-conversation-actions.js'
import { clientsConversationTools } from './tools/clients-conversations.js'
import { clientsCrmDecisionTools } from './tools/clients-crm-decisions.js'
import { clientsCrmProfileTools } from './tools/clients-crm-profiles.js'
import { clientsCrmSuggestionTools } from './tools/clients-crm-suggestions.js'
import { clientsCrmTools } from './tools/clients-crm.js'
import { clientsEmailMediaTools } from './tools/clients-email-media.js'
import { clientsFollowupTools } from './tools/clients-followups.js'
import { clientsImportTools } from './tools/clients-imports.js'
import { clientsLifecycleTools } from './tools/clients-lifecycle.js'
import { clientsMailboxConnectTools } from './tools/clients-mailbox-connect.js'
import { clientsMailAccountTools } from './tools/clients-mail-accounts.js'
import { clientsMetaConnectTools } from './tools/clients-meta-connect.js'
import { clientsNewsletterTools } from './tools/clients-newsletter.js'
import { clientsOutboxReviewTools } from './tools/clients-outbox-review.js'
import { clientsOutboxTools } from './tools/clients-outbox.js'
import { clientsOutreachTools } from './tools/clients-outreach.js'
import { clientsOverviewTools } from './tools/clients-overview.js'
import { clientsReceivedAttachmentTools } from './tools/clients-received-attachments.js'
import { clientsSavedReplyTools } from './tools/clients-saved-replies.js'
import { clientsChannelListTool, clientsSendTools } from './tools/clients-send.js'
import { clientsServiceRequestsTool, clientsServiceTools } from './tools/clients-services.js'
import { clientsSignupFormTools } from './tools/clients-signup-forms.js'
import { clientsTemplateTools } from './tools/clients-templates.js'
import { clientsTranslationTools } from './tools/clients-translation.js'
import { clientsWebsiteChatTools } from './tools/clients-website-chat.js'
import { codeReviewTools } from './tools/code-reviews.js'
import { codingSessionTools } from './tools/coding-sessions.js'
import { t3SessionTools } from './tools/t3-sessions.js'
import { documentFileTools } from './tools/document-files.js'
import { documentPackageTools } from './tools/document-packages.js'
import { documentPublishTools } from './tools/document-publish.js'
import { documentSearchTools } from './tools/document-search.js'
import { documentSharingTools } from './tools/document-sharing.js'
import { documentTools } from './tools/documents.js'
import { emailSignatureTools } from './tools/email-signatures.js'
import {
  financeBillingToolsGroup, financeCashToolsGroup, financeLedgerToolsGroup,
  financePayablesToolsGroup, financeReportsToolsGroup,
} from './tools/finance.js'
import { labelTools } from './tools/labels.js'
import { mailTools } from './tools/mail.js'
import { phoneCallTools } from './tools/phone-calls.js'
import { projectTools } from './tools/projects.js'
import { retainedImportTools } from './tools/retained-import.js'
import { sitePageTools } from './tools/site-pages.js'
import { smsApplicationTools } from './tools/sms-applications.js'
import { smsNumberAgentTools } from './tools/sms-number-agents.js'
import { smsNumberSettingsTools } from './tools/sms-number-settings.js'
import { smsNumberReadTools } from './tools/sms-numbers-read.js'
import { smsPurchaseTools } from './tools/sms-purchase.js'
import { spreadsheetTools } from './tools/spreadsheets.js'
import { t3CatalogTools } from './tools/t3-catalog.js'
import { telephoneProfileTools } from './tools/telephone-profile.js'
import { tableTools } from './tools/tables.js'
import { taskActivityTools } from './tools/task-activity.js'
import { taskAssignmentTools } from './tools/task-assignment.js'
import { taskChecklistTools } from './tools/task-checklists.js'
import { taskDependencyTools } from './tools/task-dependencies.js'
import { taskEvalTools } from './tools/task-evals.js'
import { taskDocumentLinkTools } from './tools/task-document-links.js'
import { taskSearchTools } from './tools/task-search.js'
import { taskTypeTools } from './tools/task-types.js'
import { teamAvatarUploadTool } from './tools/team-avatar.js'

export type ToolSection = {
  access: ConfigurableTeamSection | null
  domain: DomainId
  id: SectionId
  title: string
  /** Required: a section without a skill does not compile. */
  skill: SectionSkill
  /** Multi-step skills of this section, at most three. */
  workflows: SectionSkill[]
  tools: McpToolDefinition[]
}

export type McpFeatures = {
  tables: boolean
  includeBoardTasks?: boolean
  /** An evaluation arm of the `projects.ticket-context` pilot; absent in every deployment (`./skill-eval.ts`). */
  skillEvalArm?: SkillEvalArm
}

/** Tables, only where the deployment enables team databases. */
const tablesSection = (features: McpFeatures): ToolSection[] => features.tables ? [{
  id: 'tables', domain: 'tables', access: null,
  title: 'Tables',
  skill: tablesSkill, workflows: [],
  tools: tableTools(),
}] : []

/** Register each tool group in the section where a connected app will look for it. */
export const nessieMcpToolSections = (
  codingSessions?: CodingSessionToolGateway,
  catalogServices?: T3CatalogToolServices,
  features: McpFeatures = { tables: true },
): ToolSection[] => [
  {
    id: 'projects', domain: 'projects', access: 'projects',
    title: 'Projects and tickets',
    skill: projectsSkill, workflows: pilotWorkflows(features.skillEvalArm),
    tools: [
      ...workflowV2Tools,
      ...projectTools(),
      ...projectAutonomousDriveTools(),
      ...projectQualityReadinessTools(),
      ...projectCorrectionTools(),
      ...boardTools(features.includeBoardTasks),
      boardCreateTool,
      ...taskSearchTools(),
      deleteTicketTool,
      ...taskAssignmentTools(),
      ...taskActivityTools(),
      ...taskDocumentLinkTools(),
      ...taskChecklistTools(),
      ...taskEvalTools(),
      ...taskDependencyTools(),
      ...labelTools(),
      ...taskTypeTools(),
    ],
  },
  {
    id: 'code-reviews', domain: 'projects', access: 'projects',
    title: codeReviewsSkill.title,
    skill: codeReviewsSkill, workflows: [],
    tools: codeReviewTools(),
  },
  {
    id: 'documents', domain: 'documents', access: null,
    title: 'Documents',
    skill: documentsSkill, workflows: [],
    tools: [
      ...documentTools(),
      ...documentSearchTools(),
      ...documentSharingTools(),
      ...documentFileTools(),
      ...documentPackageTools(),
      ...documentPublishTools(),
    ],
  },
  {
    id: 'spreadsheets', domain: 'documents', access: null,
    title: 'Spreadsheets',
    skill: spreadsheetsSkill, workflows: [],
    tools: [
      ...spreadsheetTools(),
    ],
  },
  ...tablesSection(features),
  {
    id: 'approvals', domain: 'approvals', access: null, title: 'Approvals',
    skill: approvalsSkill, workflows: [], tools: approvalTools(),
  },
  {
    id: 'agents', domain: 'agents', access: 'admin',
    title: 'Agents',
    skill: agentsSkill, workflows: [],
    tools: [
      ...agentTools(),
      ...agentAccessTools(),
      ...agentSettingsTools(),
      ...agentTriggerTools(),
      ...agentTemplateTools(),
      ...agentTelephoneVoiceTools(),
    ],
  },
  {
    id: 'calendar', domain: 'calendar', access: 'comms',
    title: 'Calendar',
    skill: calendarSkill, workflows: [],
    tools: [
      ...calendarTools(),
    ],
  },
  {
    id: 'dev-work', domain: 'coding-sessions', access: 'dev', title: devWorkSkill.title,
    skill: devWorkSkill, workflows: [], tools: devWorkTools,
  },
  {
    id: 'computers', domain: 'coding-sessions', access: 'dev', title: computersSkill.title,
    skill: computersSkill, workflows: [], tools: computerTools,
  },
  {
    id: 'builds', domain: 'coding-sessions', access: 'dev', title: buildsSkill.title,
    skill: buildsSkill, workflows: [], tools: devBuildTools,
  },
  {
    id: 'coding-sessions', domain: 'coding-sessions', access: 'dev',
    title: 'Coding sessions',
    skill: codingSessionsSkill, workflows: [],
    tools: [
      // The everyday tools come first: a reader of the index meets them before the generated catalogue.
      ...t3SessionTools(),
      ...codingSessionTools(codingSessions),
      ...devThreadOrganizeTools(),
      ...t3CatalogTools(catalogServices),
      ...retainedImportTools(),
      ...devModelPreferencesTools(),
      ...retroTraceTools(),
    ],
  },
  {
    id: 'finance-cash', domain: 'finance', access: 'finance',
    title: 'Finance · Cash and receipts',
    skill: financeCashSkill, workflows: [],
    tools: financeCashToolsGroup(),
  },
  {
    id: 'finance-billing', domain: 'finance', access: 'finance',
    title: 'Finance · Billing and invoicing',
    skill: financeBillingSkill, workflows: [],
    tools: financeBillingToolsGroup(),
  },
  {
    id: 'finance-payables', domain: 'finance', access: 'finance',
    title: 'Finance · Supplier bills',
    skill: financePayablesSkill, workflows: [],
    tools: financePayablesToolsGroup(),
  },
  {
    id: 'finance-ledger', domain: 'finance', access: 'finance',
    title: 'Finance · General ledger and books',
    skill: financeLedgerSkill, workflows: [],
    tools: financeLedgerToolsGroup(),
  },
  {
    id: 'finance-reports', domain: 'finance', access: 'finance',
    title: 'Finance · Reports and FX',
    skill: financeReportsSkill, workflows: [],
    tools: financeReportsToolsGroup(),
  },
  {
    id: 'website', domain: 'workspace', access: 'admin',
    title: 'Website',
    skill: websiteSkill, workflows: [],
    tools: [
      ...sitePageTools(),
    ],
  },
  {
    id: 'mail', domain: 'mail', access: 'comms',
    title: 'Mail',
    skill: mailSkill, workflows: [],
    tools: mailTools(),
  },
  {
    id: 'channels-inbox', domain: 'channels', access: null,
    title: 'Channels · Inbox',
    skill: channelsInboxSkill, workflows: [],
    tools: [...channelsInboxTools(), ...channelSearchTools(), ...channelMembershipTools(), ...liveProgressTools()],
  },
  {
    id: 'clients-inbox', domain: 'clients', access: 'comms',
    title: 'Clients · Inbox',
    skill: clientsInboxSkill, workflows: [],
    tools: [
      ...clientsConversationTools(),
      ...clientsConversationActionTools(),
      ...clientsReceivedAttachmentTools(),
      ...clientsSendTools(),
      ...clientsTranslationTools(),
      ...clientsSavedReplyTools(),
      ...clientsOverviewTools(),
      ...clientsLifecycleTools(),
      clientsServiceRequestsTool(),
    ],
  },
  {
    id: 'clients-outbox', domain: 'clients', access: 'comms',
    title: 'Clients · Outbox',
    skill: clientsOutboxSkill, workflows: [],
    tools: [
      ...clientsOutboxTools(),
      ...clientsOutboxReviewTools(),
      ...clientsEmailMediaTools(),
    ],
  },
  {
    id: 'clients-signatures', domain: 'clients', access: 'comms',
    title: 'Clients · Email signatures',
    skill: clientsSignaturesSkill, workflows: [],
    tools: [
      ...emailSignatureTools(),
    ],
  },
  {
    id: 'clients-contacts', domain: 'clients', access: 'comms',
    title: 'Clients · Contacts',
    skill: clientsContactsSkill, workflows: [],
    tools: [
      ...clientsContactTools(),
    ],
  },
  {
    id: 'clients-crm', domain: 'clients', access: 'comms',
    title: 'Clients · CRM',
    skill: clientsCrmSkill, workflows: [],
    tools: [
      ...clientsCrmTools(),
      ...clientsCrmProfileTools(),
      ...clientsCrmDecisionTools(),
      ...clientsCrmSuggestionTools(),
    ],
  },
  {
    id: 'clients-imports', domain: 'clients', access: 'comms',
    title: 'Clients · Imports',
    skill: clientsImportsSkill, workflows: [],
    tools: [
      ...clientsImportTools(),
    ],
  },
  {
    id: 'clients-followups', domain: 'clients', access: 'comms',
    title: 'Clients · Follow-ups',
    skill: clientsFollowupsSkill, workflows: [],
    tools: [
      ...clientsFollowupTools(),
    ],
  },
  {
    id: 'clients-outreach', domain: 'clients', access: 'comms',
    title: 'Clients · Outreach',
    skill: clientsOutreachSkill, workflows: [],
    tools: [
      ...clientsOutreachTools(),
      ...clientsTemplateTools(),
    ],
  },
  {
    id: 'clients-newsletters', domain: 'clients', access: 'comms',
    title: 'Clients · Newsletters',
    skill: clientsNewslettersSkill, workflows: [],
    tools: [
      ...clientsNewsletterTools(),
    ],
  },
  {
    id: 'clients-forms', domain: 'clients', access: 'comms',
    title: 'Clients · Forms',
    skill: clientsFormsSkill, workflows: [],
    tools: [
      ...clientsSignupFormTools(),
      ...clientsContactFormAdminTools(),
    ],
  },
  {
    id: 'clients-channels', domain: 'clients', access: 'comms',
    title: 'Clients · Channels',
    skill: clientsChannelsSkill, workflows: [],
    tools: [
      clientsChannelListTool,
      ...clientsChannelTools(),
      ...clientsChannelAccessTools(),
      ...clientsChannelAgentTools(),
      ...clientsMetaConnectTools(),
      ...clientsMailboxConnectTools(),
      ...clientsMailAccountTools(),
      ...clientsWebsiteChatTools(),
      ...clientsServiceTools(),
    ],
  },
  {
    id: 'clients-phone', domain: 'clients', access: 'comms',
    title: 'Clients · Phone',
    skill: clientsPhoneSkill, workflows: [],
    tools: [
      ...smsNumberReadTools(),
      ...smsApplicationTools(),
      ...smsPurchaseTools(),
      ...smsNumberSettingsTools(),
      ...smsNumberAgentTools(),
      ...phoneCallTools(),
      ...telephoneProfileTools(),
    ],
  },
  {
    id: 'team', domain: 'workspace', access: 'admin',
    title: 'Team',
    skill: teamSkill, workflows: [],
    tools: [teamAvatarUploadTool],
  },
]

/** A flat view for consumers of tool definitions, with Tables included by default. */
export const nessieMcpTools = (
  codingSessions?: CodingSessionToolGateway,
  catalogServices?: T3CatalogToolServices,
  features?: McpFeatures,
): McpToolDefinition[] =>
  nessieMcpToolSections(codingSessions, catalogServices, features).flatMap(section => section.tools)
