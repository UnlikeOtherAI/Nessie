import type { ConfigurableTeamSection } from '@nessie/schemas'
import type { T3CatalogToolServices } from '@nessie/executor-manage'
import type { CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'

import { pilotWorkflows, type SkillEvalArm } from './skill-eval.js'
import type { McpToolDefinition } from './tool-context.js'
import { agentsSkill } from './skills/agents.js'
import { calendarSkill } from './skills/calendar.js'
import { channelsInboxSkill } from './skills/channels-inbox.js'
import { clientsCampaignsSkill } from './skills/clients-campaigns.js'
import { clientsChannelsSkill } from './skills/clients-channels.js'
import { clientsInboxSkill } from './skills/clients-inbox.js'
import { clientsOutboxSkill } from './skills/clients-outbox.js'
import { clientsPeopleSkill } from './skills/clients-people.js'
import { clientsPhoneSkill } from './skills/clients-phone.js'
import { codingSessionsSkill } from './skills/coding-sessions.js'
import { documentsSkill } from './skills/documents.js'
import { financeSkill } from './skills/finance.js'
import { mailSkill } from './skills/mail.js'
import { projectsSkill } from './skills/projects.js'
import type { SectionId, SectionSkill } from './skills/skill.js'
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
import { calendarTools } from './tools/calendar.js'
import { channelSearchTools } from './tools/channel-search.js'
import { channelsInboxTools } from './tools/channels-inbox.js'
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
import { clientsSendTools } from './tools/clients-send.js'
import { clientsServiceTools } from './tools/clients-services.js'
import { clientsSignupFormTools } from './tools/clients-signup-forms.js'
import { clientsTemplateTools } from './tools/clients-templates.js'
import { clientsTranslationTools } from './tools/clients-translation.js'
import { clientsWebsiteChatTools } from './tools/clients-website-chat.js'
import { codingSessionTools } from './tools/coding-sessions.js'
import { documentFileTools } from './tools/document-files.js'
import { documentPackageTools } from './tools/document-packages.js'
import { documentPublishTools } from './tools/document-publish.js'
import { documentSearchTools } from './tools/document-search.js'
import { documentSharingTools } from './tools/document-sharing.js'
import { documentTools } from './tools/documents.js'
import { emailSignatureTools } from './tools/email-signatures.js'
import { financeTools } from './tools/finance.js'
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
import { taskEvalTools } from './tools/task-evals.js'
import { taskDocumentLinkTools } from './tools/task-document-links.js'
import { taskSearchTools } from './tools/task-search.js'
import { taskTypeTools } from './tools/task-types.js'
import { teamAvatarUploadTool } from './tools/team-avatar.js'

export type ToolSection = {
  access: ConfigurableTeamSection | null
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
  id: 'tables', access: null,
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
    id: 'projects', access: 'projects',
    title: 'Projects and tickets',
    skill: projectsSkill, workflows: pilotWorkflows(features.skillEvalArm),
    tools: [
      ...projectTools(),
      ...boardTools(features.includeBoardTasks),
      ...taskSearchTools(),
      deleteTicketTool,
      ...taskAssignmentTools(),
      ...taskActivityTools(),
      ...taskDocumentLinkTools(),
      ...taskChecklistTools(),
      ...taskEvalTools(),
      ...labelTools(),
      ...taskTypeTools(),
    ],
  },
  {
    id: 'documents', access: null,
    title: 'Documents',
    skill: documentsSkill, workflows: [],
    tools: [
      ...documentTools(),
      ...documentSearchTools(),
      ...documentSharingTools(),
      ...documentFileTools(),
      ...documentPackageTools(),
      ...documentPublishTools(),
      ...spreadsheetTools(),
    ],
  },
  ...tablesSection(features),
  {
    id: 'agents', access: 'admin',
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
    id: 'calendar', access: 'comms',
    title: 'Calendar',
    skill: calendarSkill, workflows: [],
    tools: [
      ...calendarTools(),
    ],
  },
  {
    id: 'coding-sessions', access: 'dev',
    title: 'Coding sessions',
    skill: codingSessionsSkill, workflows: [],
    tools: [
      ...codingSessionTools(codingSessions),
      ...t3CatalogTools(catalogServices),
      ...retainedImportTools(),
    ],
  },
  {
    id: 'finance', access: 'finance',
    title: 'Finance',
    skill: financeSkill, workflows: [],
    tools: financeTools(),
  },
  {
    id: 'website', access: 'admin',
    title: 'Website',
    skill: websiteSkill, workflows: [],
    tools: [
      ...sitePageTools(),
    ],
  },
  {
    id: 'mail', access: 'comms',
    title: 'Mail',
    skill: mailSkill, workflows: [],
    tools: mailTools(),
  },
  {
    id: 'channels-inbox', access: null,
    title: 'Channels · Inbox',
    skill: channelsInboxSkill, workflows: [],
    tools: [...channelsInboxTools(), ...channelSearchTools()],
  },
  {
    id: 'clients-inbox', access: 'comms',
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
    ],
  },
  {
    id: 'clients-outbox', access: 'comms',
    title: 'Clients · Outbox and email',
    skill: clientsOutboxSkill, workflows: [],
    tools: [
      ...clientsOutboxTools(),
      ...clientsOutboxReviewTools(),
      ...clientsEmailMediaTools(),
      ...emailSignatureTools(),
    ],
  },
  {
    id: 'clients-people', access: 'comms',
    title: 'Clients · People and CRM',
    skill: clientsPeopleSkill, workflows: [],
    tools: [
      ...clientsContactTools(),
      ...clientsImportTools(),
      ...clientsCrmTools(),
      ...clientsCrmProfileTools(),
      ...clientsCrmDecisionTools(),
      ...clientsCrmSuggestionTools(),
      ...clientsFollowupTools(),
    ],
  },
  {
    id: 'clients-campaigns', access: 'comms',
    title: 'Clients · Campaigns',
    skill: clientsCampaignsSkill, workflows: [],
    tools: [
      ...clientsOutreachTools(),
      ...clientsTemplateTools(),
      ...clientsNewsletterTools(),
      ...clientsSignupFormTools(),
      ...clientsContactFormAdminTools(),
    ],
  },
  {
    id: 'clients-channels', access: 'comms',
    title: 'Clients · Channels',
    skill: clientsChannelsSkill, workflows: [],
    tools: [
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
    id: 'clients-phone', access: 'comms',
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
    id: 'team', access: 'admin',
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
