import { CLIENTS_CRM_WATCH_TOOL_ID, CLIENTS_OUTREACH_MANAGE_TOOL_ID, CLIENTS_TEMPLATE_MANAGE_TOOL_ID,
  CLIENTS_EMAIL_ACCOUNT_MANAGE_TOOL_ID, ClientsEmailAccountManageInputSchema,
  CLIENTS_WORKSPACE_CHANGE_TOOL_ID, CLIENTS_WORKSPACE_READ_TOOL_ID,
  ClientsWorkspaceChangeInputSchema, ClientsWorkspaceReadInputSchema,
  CLIENTS_CRM_PROFILE_READ_TOOL_ID, CLIENTS_CRM_PROFILE_WRITE_TOOL_ID,
  CLIENTS_CRM_READ_TOOL_ID, CLIENTS_CRM_RECORD_WRITE_TOOL_ID, CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID,
  ClientsCrmReadInputSchema, ClientsCrmRecordWriteInputSchema, ClientsCrmSchemaWriteInputSchema,
  ClientsCrmProfileReadInputSchema, ClientsCrmProfileWriteInputSchema,
  ClientsCrmWatchInputSchema, ClientsOutreachManageInputSchema,
  ClientsTemplateManageInputSchema } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const management = {
  category: 'clients' as const, safe: false, requiresLiveRequester: true, requiresExplicitGrant: true,
  deriveParametersFromInputSchema: true as const,
  parameters: { type: 'object' as const, properties: { action: { type: 'string' } }, required: ['action'] },
}

/** Person-requested management. The worker derives complete schemas from the canonical inputs. */
export const CLIENTS_MANAGEMENT_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    // A read: a scheduled run of an agent on a Clients channel reads as the person who set the schedule.
    ...management, safe: true, requiresLiveRequester: false,
    id: CLIENTS_CRM_READ_TOOL_ID, label: 'Read Client Records And Fields',
    summary: 'Read the live CRM model, typed fields and permitted records.',
    description: 'Catalogue/schema/list/get native CRM records through the canonical Clients product service. '
      + 'Read the object schema before writing and retain the returned authority/schema/record revisions. '
      + 'Use kind objects and its live objectId for custom objects. Typed opening hours and field presentation '
      + 'match the UI. CRM data stays upstream; returned values are requester-private source evidence. '
      + 'In a scheduled run you read as the person who set the schedule.',
    inputSchema: ClientsCrmReadInputSchema,
  },
  {
    ...management, id: CLIENTS_CRM_RECORD_WRITE_TOOL_ID, label: 'Save Typed Client Records',
    summary: 'Create or update typed CRM records through Clients.',
    description: 'Save only named fields using the exact live authority/schema/record revisions last read. '
      + 'Read back before reporting success. Hours use the typed schema rather than a note. '
      + 'Native redaction, conflict, data policy and source-disclosure checks remain. '
      + 'This is a bounded product action, not an arbitrary native MCP invocation or approval continuation.',
    inputSchema: ClientsCrmRecordWriteInputSchema,
  },
  {
    ...management, id: CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID, label: 'Change Typed Client Fields',
    summary: 'Request a reviewed native CRM field or object definition.',
    description: 'Per-call human approval covers exact field_define/update/archive or object_define arguments. '
      + 'Uses the live catalogue and authority/schema revisions. Defining typed hours also saves the product’s '
      + 'hours presentation, so UI and MCP edit the same structured values. Native admin/protected-field '
      + 'checks and native approvals remain. A single typed custom field needs no whole-profile installation. '
      + 'After a lost Hours-definition response, read fresh schema and repeat the exact reviewed definition '
      + 'with fresh revisions to reconcile its presentation; an existing raw JSON field alone is not completion.',
    requiresApproval: true, inputSchema: ClientsCrmSchemaWriteInputSchema,
  },
  {
    ...management, id: CLIENTS_OUTREACH_MANAGE_TOOL_ID, label: 'Manage Outreach Drafts',
    summary: 'Prepare outreach batches or update the From address and signature on Outbox drafts.',
    description: 'Work in Clients → Outreach as the live requesting person, inside their selected team. '
      + 'In your Personal Assistant chat, use outbox_senders and outbox_drafts to find private mailboxes and '
      + 'editable To review emails. Use outbox_set_sender with up to 50 exact IDs and revisions, an optional '
      + 'Markdown signature (including inline images), and previousSignature when replacing an existing footer. '
      + 'These drafts stay in review until the owner sends them. '
      + 'Use batch_list to resolve IDs and batch_get before changing an existing batch. '
      + 'Use channels_list/contact_lists to resolve sender and audience names. '
      + 'Actions: batch_list/get/create/update/review/cancel, recipients_list and settings_get/update. '
      + 'Drafts, fields and revisions match the UI. Inspect the canonical action schema from tool_catalog. '
      + 'Actual Send/Resume stays with a person in Clients or the existing clients_batch_propose approval card. '
      + 'This tool cannot approve, grant channel/app access, or act on a customer wake.',
    inputSchema: ClientsOutreachManageInputSchema,
  },
  {
    ...management, id: CLIENTS_TEMPLATE_MANAGE_TOOL_ID, label: 'Manage Message Templates',
    summary: 'Create or edit reusable wording, language variants and provider submissions.',
    description: 'Use template_list/get to read saved wording, then template_create/update, variant_save/translate '
      + 'or whatsapp_submit. Follow the canonical action schema from tool_catalog. Archive/restore uses '
      + 'template_update. Translation uses the team policy and preserves merge fields. WhatsApp submission '
      + 'requests provider approval and sends no customer message. Current person, team and manager '
      + 'authority match Clients → Outreach → Templates. No customer wake or schedule may act.',
    inputSchema: ClientsTemplateManageInputSchema,
  },
  {
    ...management, id: CLIENTS_EMAIL_ACCOUNT_MANAGE_TOOL_ID, label: 'Manage Email Accounts',
    summary: 'List, read and edit connected email accounts; never a password or mail server.',
    description: 'Work on the email accounts connected in Clients as the live requesting person, inside their '
      + 'selected team. account_list returns the team’s shared IMAP/SMTP accounts they can see and their own '
      + 'accounts this agent is allowed to use. account_get returns one account they may edit, with '
      + 'canChangeServers and canChangeUsername. account_update renames it (changes.label) or changes its '
      + 'username, ports or transport security in place: Nessie signs in with the stored password to check a '
      + 'new sign-in before saving it, and nothing is disconnected. A new password, or another mail server, is '
      + 'typed by the person in Edit on the account’s page and is never an argument. Sharing, transferring, '
      + 'agent access and disconnecting stay with the person. Google and Microsoft accounts have no stored '
      + 'sign-in to edit. Inspect the canonical action schema from tool_catalog.',
    inputSchema: ClientsEmailAccountManageInputSchema,
  },
  {
    ...management, id: CLIENTS_WORKSPACE_READ_TOOL_ID, label: 'Read Across Clients',
    summary: 'Find and run any Clients read: inbox, people, lists, campaigns, channels, phone.',
    description: 'Everything a person can look at in Clients, as the live requesting person in their selected '
      + 'team. tools_list returns the Clients sections, or one section’s tools with their effects when section '
      + 'is given. tools_describe returns the descriptions and exact input schemas of up to 8 named tools. '
      + 'tool_read runs one tool whose effect is read, with arguments matching its schema. These are the same '
      + 'tools a program connected over MCP uses, each over the function the page calls, so what the person '
      + 'may not see is not returned. Use a narrower Clients tool when one fits. Results are the requester’s '
      + 'private source evidence.',
    inputSchema: ClientsWorkspaceReadInputSchema,
  },
  {
    ...management, id: CLIENTS_WORKSPACE_CHANGE_TOOL_ID, label: 'Change Across Clients',
    summary: 'Run any other Clients change by name, once the person approves that exact call.',
    description: 'Everything a person can change in Clients except sending, as the live requesting person in '
      + 'their selected team. Find the tool and its schema with clients_workspace_read first. tool_write runs '
      + 'one tool whose effect is write, tool_delete one whose effect is delete, with arguments matching its '
      + 'schema. Each call is shown to the person with its exact name and arguments and runs only when they '
      + 'approve it. It cannot send or schedule a message to a customer, place a call, buy a number, grant '
      + 'itself access or act on a customer wake: those stay with the person or their own approval cards.',
    requiresApproval: true, inputSchema: ClientsWorkspaceChangeInputSchema,
  },
  {
    ...management, id: CLIENTS_CRM_WATCH_TOOL_ID, label: 'Manage Personal CRM Watches',
    summary: 'Read, enable, update or pause the requester’s own CRM record watch.',
    description: 'Use read for the requester’s current record watch and targets for existing eligible agents. '
      + 'Save uses the same typed configuration, expected revision and live schema/authority revisions as '
      + 'the record’s eye control. It creates no agent permission and never changes another person’s watch. '
      + 'Criteria are interpreted by the watch model. The requester’s preference stays private. '
      + 'Only their live PA home, or an explicitly granted shared agent in its bound project conversation or in '
      + 'the person’s own direct conversation with it, may act.',
    inputSchema: ClientsCrmWatchInputSchema,
  },
  {
    ...management, id: CLIENTS_CRM_PROFILE_READ_TOOL_ID, label: 'Review Advanced CRM Profile Setup',
    summary: 'Read the native catalogue, setup progress or an advanced schema proposal.',
    description: 'Deliberate machine-only administration: catalogue/status/review an advanced CRM profile. '
      + 'Ordinary people access needs no profile installation. Review exposes exact proposed changes, '
      + 'proposalHash and authority/schema revisions; present those before requesting an installation. '
      + 'Install a whole profile only when the person requests that reviewed model. Requires CRM admin authority.',
    inputSchema: ClientsCrmProfileReadInputSchema,
  },
  {
    ...management, id: CLIENTS_CRM_PROFILE_WRITE_TOOL_ID, label: 'Apply Reviewed CRM Profile Setup',
    summary: 'Request an explicitly reviewed profile installation, mapping or safe next step.',
    description: 'Requires a per-call human approval for the exact frozen install/mapping/advance arguments. '
      + 'Use the reviewed proposalHash and live authority/schema revisions, or the existing setupId. '
      + 'Canonical admin checks remain. Native confirmation/approval cannot be accepted here: '
      + 'acceptContinuation:true is refused and pending setup must be reported to the person. '
      + 'Report pending setup and its next required decision to the person.',
    requiresApproval: true, inputSchema: ClientsCrmProfileWriteInputSchema,
  },
]
