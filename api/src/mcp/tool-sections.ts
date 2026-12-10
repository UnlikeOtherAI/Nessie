import type { ConfigurableTeamSection } from '@nessie/schemas'
import type { T3CatalogToolServices } from '@nessie/executor-manage'
import type { CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'

import type { McpToolDefinition } from './tool-context.js'
import { agentAccessTools } from './tools/agent-access.js'
import { agentSettingsTools } from './tools/agent-settings.js'
import { agentTelephoneVoiceTools } from './tools/agent-telephone-voice.js'
import { agentTemplateTools } from './tools/agent-templates.js'
import { agentTriggerTools } from './tools/agent-triggers.js'
import { agentTools } from './tools/agents.js'
import { deleteTicketTool } from './tools/task-delete.js'
import { boardTools } from './tools/boards.js'
import { calendarTools } from './tools/calendar.js'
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
import { taskDocumentLinkTools } from './tools/task-document-links.js'
import { taskSearchTools } from './tools/task-search.js'
import { taskTypeTools } from './tools/task-types.js'
import { teamAvatarUploadTool } from './tools/team-avatar.js'

export type ToolSection = {
  access: ConfigurableTeamSection | null
  id: string
  title: string
  summary: string
  tools: McpToolDefinition[]
}

/** Register each tool group in the section where a connected app will look for it. */
export const nessieMcpToolSections = (
  codingSessions?: CodingSessionToolGateway,
  catalogServices?: T3CatalogToolServices,
  features: { tables: boolean } = { tables: true },
): ToolSection[] => [
  {
    id: 'projects', access: 'projects',
    title: 'Projects and tickets',
    summary: 'Find projects, manage boards and tickets, and work with people and labels.',
    tools: [
      ...projectTools(),
      ...boardTools(),
      ...taskSearchTools(),
      deleteTicketTool,
      ...taskAssignmentTools(),
      ...taskActivityTools(),
      ...taskDocumentLinkTools(),
      ...taskChecklistTools(),
      ...labelTools(),
      ...taskTypeTools(),
    ],
  },
  {
    id: 'documents', access: null,
    title: 'Documents',
    summary: 'Find and draft knowledge pages, work with files and spreadsheets, and manage sharing.',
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
  ...(features.tables ? [{
    id: 'tables', access: null,
    title: 'Tables',
    summary: 'Inspect and query team tables, and change their rows and structure.',
    tools: [
      ...tableTools(),
    ],
  }] : []),
  {
    id: 'agents', access: 'admin',
    title: 'Agents',
    summary: 'Find and configure the team’s AI agents: settings, instructions, skills, memory, tools and computers, '
      + 'conversations, triggers, templates, sub-agents and telephone voices.',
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
    summary: 'See who in the team is busy, away or free, schedule a meeting, and keep calendars in Nessie.',
    tools: [
      ...calendarTools(),
    ],
  },
  {
    id: 'coding-sessions', access: 'dev',
    title: 'Coding sessions',
    summary: 'Find and work with coding sessions, their catalogs and retained imports.',
    tools: [
      ...codingSessionTools(codingSessions),
      ...t3CatalogTools(catalogServices),
      ...retainedImportTools(),
    ],
  },
  {
    id: 'finance', access: 'finance',
    title: 'Finance',
    summary: 'Read cash books, receipts, statements, reports, drafts, invoices, credits, settlements and clients, '
      + 'and prepare the records a person can review.',
    tools: financeTools(),
  },
  {
    id: 'website', access: 'admin',
    title: 'Website',
    summary: 'Find a hosted page and inspect or update its content.',
    tools: [
      ...sitePageTools(),
    ],
  },
  {
    id: 'mail', access: 'comms',
    title: 'Mail',
    summary:
      'Search, read, organise, draft, and send across Gmail, Microsoft 365, and IMAP mailboxes, plus save '
      + 'attachments to Documents or Finance, create project tickets, and answer calendar invites.',
    tools: mailTools(),
  },
  {
    id: 'channels-inbox', access: null,
    title: 'Channels · Inbox',
    summary:
      'Read team Channels › Inbox unreads and followed threads, read channels and DMs, mark read, and reply.',
    tools: channelsInboxTools(),
  },
  {
    id: 'clients-inbox', access: 'comms',
    title: 'Clients · Inbox',
    summary: 'Read and manage customer conversations, replies, translations, and sales stages.',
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
    summary: 'Review prepared emails, work with email media and configure signatures.',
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
    summary: 'Manage contacts, lists, imports, CRM records, watches and follow-up tasks.',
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
    summary: 'Manage outreach, templates, newsletters, signup forms and contact forms.',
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
    summary: 'Configure channels, access, agents, mailbox and Meta connections, website chat and services.',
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
    summary: 'Manage phone numbers, applications, purchases, answering agents, calls and your own telephone number.',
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
    summary: 'Replace the selected team’s avatar with permission from the person who connected the program.',
    tools: [teamAvatarUploadTool],
  },
]

/** A flat view for consumers of tool definitions, with Tables included by default. */
export const nessieMcpTools = (
  codingSessions?: CodingSessionToolGateway,
  catalogServices?: T3CatalogToolServices,
  features?: { tables: boolean },
): McpToolDefinition[] =>
  nessieMcpToolSections(codingSessions, catalogServices, features).flatMap(section => section.tools)
