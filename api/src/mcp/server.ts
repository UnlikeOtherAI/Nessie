import { UoaRosterIdentityError } from '@nessie/team-admin'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import {
  selectConnectionTeam,
  teamIdInput,
  teamListTool,
  type McpConnection,
} from './connection-teams.js'
import { McpScopeError } from './scopes.js'
import { NESSIE_MCP_SERVER } from './server-identity.js'
import { agentTemplateTools } from './tools/agent-templates.js'
import { agentTelephoneVoiceTools } from './tools/agent-telephone-voice.js'
import { agentTools } from './tools/agents.js'
import { taskAssignmentTools } from './tools/task-assignment.js'
import { boardTools } from './tools/boards.js'
import { clientsContactTools } from './tools/clients-contacts.js'
import { clientsContactFormAdminTools } from './tools/clients-contact-form-admin.js'
import { clientsCrmSuggestionTools } from './tools/clients-crm-suggestions.js'
import { clientsImportTools } from './tools/clients-imports.js'
import { clientsCrmTools } from './tools/clients-crm.js'
import { clientsFollowupTools } from './tools/clients-followups.js'
import { clientsCrmProfileTools } from './tools/clients-crm-profiles.js'
import { clientsCrmDecisionTools } from './tools/clients-crm-decisions.js'
import { clientsConversationTools } from './tools/clients-conversations.js'
import { clientsLifecycleTools } from './tools/clients-lifecycle.js'
import { clientsOverviewTools } from './tools/clients-overview.js'
import { clientsSavedReplyTools } from './tools/clients-saved-replies.js'
import { clientsConversationActionTools } from './tools/clients-conversation-actions.js'
import { clientsReceivedAttachmentTools } from './tools/clients-received-attachments.js'
import { clientsOutboxTools } from './tools/clients-outbox.js'
import { clientsTranslationTools } from './tools/clients-translation.js'
import { clientsOutboxReviewTools } from './tools/clients-outbox-review.js'
import { clientsEmailMediaTools } from './tools/clients-email-media.js'
import { clientsNewsletterTools } from './tools/clients-newsletter.js'
import { clientsSendTools } from './tools/clients-send.js'
import { clientsSignupFormTools } from './tools/clients-signup-forms.js'
import { clientsChannelTools } from './tools/clients-channels.js'
import { clientsChannelAccessTools } from './tools/clients-channel-access.js'
import { clientsMetaConnectTools } from './tools/clients-meta-connect.js'
import { clientsMailboxConnectTools } from './tools/clients-mailbox-connect.js'
import { clientsChannelAgentTools } from './tools/clients-channel-agents.js'
import { phoneCallTools } from './tools/phone-calls.js'
import { telephoneProfileTools } from './tools/telephone-profile.js'
import { smsNumberAgentTools } from './tools/sms-number-agents.js'
import { smsNumberSettingsTools } from './tools/sms-number-settings.js'
import { clientsOutreachTools } from './tools/clients-outreach.js'
import { clientsTemplateTools } from './tools/clients-templates.js'
import { emailSignatureTools } from './tools/email-signatures.js'
import { clientsWebsiteChatTools } from './tools/clients-website-chat.js'
import { clientsServiceTools } from './tools/clients-services.js'
import { smsApplicationTools } from './tools/sms-applications.js'
import { smsNumberReadTools } from './tools/sms-numbers-read.js'
import { smsPurchaseTools } from './tools/sms-purchase.js'
import { documentPublishTools } from './tools/document-publish.js'
import { documentTools } from './tools/documents.js'
import { documentSharingTools } from './tools/document-sharing.js'
import { documentFileTools } from './tools/document-files.js'
import { documentPackageTools } from './tools/document-packages.js'
import { labelTools } from './tools/labels.js'
import { projectTools } from './tools/projects.js'
import { spreadsheetTools } from './tools/spreadsheets.js'
import { tableTools } from './tools/tables.js'
import { sitePageTools } from './tools/site-pages.js'
import { codingSessionTools } from './tools/coding-sessions.js'
import { retainedImportTools } from './tools/retained-import.js'
import { t3CatalogTools } from './tools/t3-catalog.js'
import type { T3CatalogToolServices } from '@nessie/executor-manage'
import { boundedCodingSessionToolResult, type CodingSessionToolGateway } from '@nessie/executor-manage/coding-session-tools'
import { taskChecklistTools } from './tools/task-checklists.js'
import { taskActivityTools } from './tools/task-activity.js'
import { taskTypeTools } from './tools/task-types.js'
import { McpImageResult, type McpToolDefinition, type McpToolEffect } from './tool-context.js'

/**
 * The Nessie MCP server.
 *
 * Built fresh per request rather than kept as a singleton: each call
 * authenticates its own credential and runs as its own person, so there is no
 * cross-request state to hold — which is also what keeps this endpoint safe to
 * run behind more than one replica without pinning a session to one of them.
 */

/**
 * Every tool this server can list. `tables: false` leaves out the
 * `nessie_table_*` tools, which a deployment with Tables off does not have;
 * the default lists them, which is what a test of the whole catalogue wants.
 */
export const nessieMcpTools = (codingSessions?: CodingSessionToolGateway,
  catalogServices?: T3CatalogToolServices, features: { tables: boolean } = { tables: true }): McpToolDefinition[] => [
  ...codingSessionTools(codingSessions),
  ...t3CatalogTools(catalogServices),
  ...retainedImportTools(),
  ...projectTools(),
  ...boardTools(),
  ...taskAssignmentTools(),
  ...taskActivityTools(),
  ...taskChecklistTools(),
  ...labelTools(),
  ...taskTypeTools(),
  ...documentTools(),
  ...documentSharingTools(),
  ...documentFileTools(),
  ...documentPackageTools(),
  ...documentPublishTools(),
  ...spreadsheetTools(),
  ...(features.tables ? tableTools() : []),
  ...clientsConversationTools(),
  ...clientsLifecycleTools(),
  ...clientsOverviewTools(),
  ...clientsSavedReplyTools(),
  ...clientsConversationActionTools(),
  ...clientsReceivedAttachmentTools(),
  ...clientsSendTools(),
  ...clientsChannelTools(),
  ...clientsChannelAccessTools(),
  ...clientsMetaConnectTools(),
  ...clientsMailboxConnectTools(),
  ...clientsChannelAgentTools(),
  ...smsNumberSettingsTools(),
  ...smsNumberAgentTools(),
  ...phoneCallTools(),
  ...telephoneProfileTools(),
  ...clientsContactTools(),
  ...clientsCrmSuggestionTools(),
  ...clientsImportTools(),
  ...clientsContactFormAdminTools(),
  ...clientsCrmTools(),
  ...clientsFollowupTools(),
  ...clientsCrmProfileTools(),
  ...clientsCrmDecisionTools(),
  ...clientsNewsletterTools(),
  ...clientsOutreachTools(),
  ...clientsOutboxTools(),
  ...clientsTranslationTools(),
  ...clientsOutboxReviewTools(),
  ...clientsEmailMediaTools(),
  ...clientsTemplateTools(),
  ...clientsSignupFormTools(),
  ...clientsWebsiteChatTools(),
  ...clientsServiceTools(),
  ...emailSignatureTools(),
  ...smsNumberReadTools(),
  ...smsApplicationTools(),
  ...smsPurchaseTools(),
  ...sitePageTools(),
  ...agentTools(),
  ...agentTelephoneVoiceTools(),
  ...agentTemplateTools(),
]

/**
 * Refusals are results, not transport errors.
 *
 * A missing scope or an unreachable project is something the agent should read
 * and act on — ask for the scope, pick another project — so it comes back as
 * content with `isError`, which the protocol defines for exactly this. A thrown
 * exception would instead surface as a JSON-RPC failure the model cannot
 * reason about.
 */
const toolResult = (payload: unknown, isError?: boolean) => ({
  content: [{ text: JSON.stringify(payload, null, 2), type: 'text' as const }],
  // A result carrying `error` IS an error, however it was produced. Tools
  // return refusals rather than throwing — a denied policy, an unreachable
  // project, a read-only board — and marking those `isError: false` told the
  // client the call had succeeded while handing the model an error object to
  // interpret on its own. Derived here rather than passed by each call site,
  // so a new tool cannot forget.
  isError:
    isError
    ?? (typeof payload === 'object'
      && payload !== null
      && 'error' in payload
      && (payload as { error?: unknown }).error !== undefined),
})

/** The MCP annotations a declared effect means; see `McpToolEffect`. */
export const toolAnnotations = (effect: McpToolEffect) =>
  effect === 'read'
    ? { readOnlyHint: true }
    : { destructiveHint: effect === 'delete', readOnlyHint: false }

export const buildNessieMcpServer = (
  connection: McpConnection, codingSessions?: CodingSessionToolGateway,
  catalogServices?: T3CatalogToolServices,
): McpServer => {
  const multiTeam = connection.teams.length > 1
  const server = new McpServer(
    {
      icons: [...NESSIE_MCP_SERVER.icons].map((icon) => ({ ...icon, sizes: [...icon.sizes] })),
      name: NESSIE_MCP_SERVER.name,
      title: NESSIE_MCP_SERVER.title,
      version: NESSIE_MCP_SERVER.version,
      websiteUrl: NESSIE_MCP_SERVER.websiteUrl,
    },
    {
      instructions:
        'Nessie work surfaces. Start with nessie_project_list: tickets live on the '
        + 'boards of a project (nessie_board_list, nessie_board_get), and '
        + 'documents in knowledge spaces (nessie_space_list). '
        + 'Boards cover both Nessie-native boards and those '
        + 'mirrored from Linear, Jira, GitHub and Trello — every task says which '
        + 'it is and whether writes through Nessie reach the external system. '
        + 'A task carries a type of its board, labels, Markdown comments and files; an image in a '
        + 'description or comment is `![alt](/api/attachments/<id>)` after '
        + 'nessie_task_attachment_add. '
        + 'Documents are the knowledge base. '
        + 'nessie_doc_get names each document’s editing tools: native document drafts, nessie_sheet_* spreadsheets, '
        + 'wireframe package deltas, or original-file source reads and version writes for every uploaded format. '
        + 'Preserve binary formats with a format-aware editor; never save extracted text over original file bytes. '
        + 'Clients is the team’s customer side: nessie_clients_conversation_list is its inbox across '
        + 'email, SMS, Facebook, Instagram and website chat; contacts, contact lists, newsletters '
        + '(prepared here, sent by a person) and contact forms sit beside it. '
        + 'Native CRM records and typed fields are available through nessie_clients_crm_catalog_get; '
        + 'read its model and revisions before creating or editing records with nessie_clients_crm_record_create/update. '
        + 'Outreach batches, saved message templates and channel service setup are also available: '
        + 'nessie_clients_outreach_list, nessie_clients_template_list and nessie_clients_service_channels_list. '
        + 'Review a batch before sending its exact revision; sending or resuming needs clients_send. '
        + 'Find prepared emails in nessie_clients_outbox_list, choose a mailbox with '
        + 'nessie_clients_outbox_email_senders_list and edit From, To and Cc with nessie_clients_outbox_email_update. '
        + 'The reviewed revision can be sent or scheduled with nessie_clients_outbox_email_send. '
        + 'Messaging a customer (nessie_clients_reply_send) needs its own permission. '
        + 'Agents are the team’s AI colleagues: nessie_agent_list reads them, nessie_agent_create and '
        + 'nessie_agent_update shape one, and nessie_agent_team_get shows which sub-agents an agent hands work to. '
        + 'nessie_agent_sub_agent_hire gives an agent a ready-made sub-agent (a low-cost web researcher) in one step. '
        + 'Every tool runs as the person who '
        + 'approved this credential and can reach only what they can reach.'
        + (multiTeam
          ? ' This connection reaches several teams (nessie_team_list); every call names one with `teamId`.'
          : ''),
    },
  )

  const teamList = teamListTool(connection.teams)
  server.registerTool(
    teamList.name,
    {
      annotations: toolAnnotations('read'),
      description: teamList.description,
      inputSchema: {},
      title: teamList.title,
    },
    async () => toolResult(teamList.run()),
  )

  const tables = connection.tablesEnabled === true
  for (const tool of nessieMcpTools(codingSessions, catalogServices, { tables })) {
    server.registerTool(
      tool.name,
      {
        annotations: { ...toolAnnotations(tool.effect), ...(tool.openWorld ? { openWorldHint: true } : {}) },
        description: tool.description,
        inputSchema: { ...tool.inputSchema, ...teamIdInput(connection.teams) },
        title: tool.title,
      },
      async (input: Record<string, unknown>) => {
        const selected = selectConnectionTeam(connection.teams, input.teamId)
        if ('error' in selected) return toolResult(selected, true)
        const resolved = await connection.contextIn(selected.team)
        if ('error' in resolved) return toolResult(resolved, true)
        const toolInput = { ...input }
        delete toolInput.teamId
        try {
          const payload = await tool.run(resolved.context, toolInput)
          if (tool.returnsMcpResult) return boundedCodingSessionToolResult(payload)
          if (payload instanceof McpImageResult) {
            const result = toolResult(payload.metadata)
            return { ...result, content: [...result.content, payload.image] }
          }
          return toolResult(payload)
        } catch (error) {
          if (error instanceof McpScopeError) {
            return toolResult({ error: error.message, scope: error.required }, true)
          }
          if (error instanceof UoaRosterIdentityError) {
            return toolResult({ code: 'UOA_SESSION_REQUIRED',
              error: 'Sign in with UnlikeOtherAI and reconnect this agent to read ticket people.' }, true)
          }
          // Anything else is a real fault. Log it server-side and hand the
          // agent a bounded message: an upstream error string can carry
          // details of other tenants' data, and a tool result is the one place
          // that would be read straight into a model's context.
          console.error(`[mcp] tool ${tool.name} failed`, error)
          return toolResult(
            { error: `The \`${tool.name}\` call failed. The failure was logged.` },
            true,
          )
        }
      },
    )
  }

  return server
}
