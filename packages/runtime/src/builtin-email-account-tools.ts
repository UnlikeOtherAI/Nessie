import { z } from 'zod'
import {
  CLIENTS_SERVICE_CONFIGURE_TOOL_ID, CommsEndpointServiceInputSchema, EmailCommsAgentModeSchema,
  MailAutomationSettingsInputSchema, SetMailSyncSettingsSchema, UpdateMailboxConnectionProgramInputSchema,
} from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const EMAIL_ACCOUNT_SYNC_SETTINGS_TOOL_ID = 'email_account_sync_settings'
export const EMAIL_ACCOUNT_LIST_TOOL_ID = 'email_account_list'
export const EMAIL_ACCOUNT_CONNECT_TOOL_ID = 'email_account_connect'
export const EMAIL_ACCOUNT_CHECK_TOOL_ID = 'email_account_check'
export const EMAIL_ACCOUNT_DISCONNECT_TOOL_ID = 'email_account_disconnect'
export const EMAIL_ACCOUNT_AGENT_ACCESS_TOOL_ID = 'email_account_agent_access'
export const EMAIL_ACCOUNT_UPDATE_TOOL_ID = 'email_account_update'
export const EMAIL_ACCOUNT_ACTIONS_READ_TOOL_ID = 'email_account_actions_read'
export const EMAIL_ACCOUNT_ACTIONS_SET_TOOL_ID = 'email_account_actions_set'
export const EMAIL_ACCOUNT_CLIENTS_ACCESS_TOOL_ID = 'email_account_clients_access'

const AccountKindSchema = z.enum(['provider', 'mailbox'])

const EmailAccountListToolInputSchema = z.object({}).strict()

const EmailAccountConnectToolInputSchema = z.object({
  scope: z.enum(['user', 'team']).default('user'),
}).strict()

const EmailAccountReferenceToolInputSchema = z.object({
  accountId: z.string().uuid(),
  accountKind: AccountKindSchema,
}).strict()

const EmailAccountAgentAccessToolInputSchema = z.object({
  accountId: z.string().uuid(),
  agentId: z.string().uuid(),
  allowed: z.boolean(),
}).strict()

/** The edit a person makes in the mailbox's Edit form, without the password: that is typed, never passed. */
const EmailAccountUpdateToolInputSchema = UpdateMailboxConnectionProgramInputSchema.extend({
  accountId: z.string().uuid(),
}).strict().refine((input) => Object.keys(input).length > 1, 'Name at least one field to change')

const EmailAccountSyncSettingsInputSchema = EmailAccountReferenceToolInputSchema.extend({
  pollIntervalMinutes: SetMailSyncSettingsSchema.shape.pollIntervalMinutes.optional(),
}).strict()

const EmailAccountActionsSetInputSchema = EmailAccountReferenceToolInputSchema.extend({
  settings: MailAutomationSettingsInputSchema,
}).strict()

const EmailAccountClientsAccessInputSchema = z.object({
  accountId: z.string().uuid(),
  agentId: z.string().uuid().optional(),
  allowed: z.boolean().optional(),
  mode: EmailCommsAgentModeSchema.nullable().optional(),
  questionChannelId: z.string().uuid().nullable().optional(),
}).strict().refine((input) => input.allowed === undefined && input.mode === undefined
    && input.questionChannelId === undefined || input.agentId !== undefined,
  'Changing Clients access requires an agentId')
  .refine((input) => input.allowed === undefined || input.mode === undefined && input.questionChannelId === undefined,
    'Choose either the legacy helper allowed control or an explicit named-agent mode')
  .refine(input => input.mode !== null || input.questionChannelId === undefined,
    'Remove a role without configuring a question channel')

/** `clients_service_configure`: the Services section's reads and writes, one action per call. */
export const ClientsServiceConfigureInputSchema = z.object({
  endpointId: z.string().uuid().optional(),
  action: z.enum(['read', 'save', 'pause', 'resume', 'delete']).default('read'),
  serviceId: z.string().uuid().optional(),
  service: CommsEndpointServiceInputSchema.optional(),
}).strict()
  .refine((input) => input.action === 'read' || input.endpointId !== undefined, 'Changing a service needs its endpointId')
  .refine((input) => !['pause', 'resume', 'delete'].includes(input.action) || input.serviceId !== undefined,
    'Pausing, resuming or deleting needs the serviceId')
  .refine((input) => (input.action === 'save') === (input.service !== undefined),
    'service is given exactly when saving')

const EMAIL_ACCOUNT_TOOL_INPUT_SCHEMAS = {
  [EMAIL_ACCOUNT_SYNC_SETTINGS_TOOL_ID]: EmailAccountSyncSettingsInputSchema,
  [EMAIL_ACCOUNT_CLIENTS_ACCESS_TOOL_ID]: EmailAccountClientsAccessInputSchema,
  [CLIENTS_SERVICE_CONFIGURE_TOOL_ID]: ClientsServiceConfigureInputSchema,
  [EMAIL_ACCOUNT_ACTIONS_READ_TOOL_ID]: EmailAccountReferenceToolInputSchema,
  [EMAIL_ACCOUNT_ACTIONS_SET_TOOL_ID]: EmailAccountActionsSetInputSchema,
  [EMAIL_ACCOUNT_LIST_TOOL_ID]: EmailAccountListToolInputSchema,
  [EMAIL_ACCOUNT_CONNECT_TOOL_ID]: EmailAccountConnectToolInputSchema,
  [EMAIL_ACCOUNT_CHECK_TOOL_ID]: EmailAccountReferenceToolInputSchema,
  [EMAIL_ACCOUNT_DISCONNECT_TOOL_ID]: EmailAccountReferenceToolInputSchema,
  [EMAIL_ACCOUNT_AGENT_ACCESS_TOOL_ID]: EmailAccountAgentAccessToolInputSchema,
  [EMAIL_ACCOUNT_UPDATE_TOOL_ID]: EmailAccountUpdateToolInputSchema,
} as const

export const isEmailAccountTool = (toolName: string): boolean =>
  Object.hasOwn(EMAIL_ACCOUNT_TOOL_INPUT_SCHEMAS, toolName)

/**
 * The lifecycle tools are a credential boundary, so their arguments are parsed
 * before policy, audit or approval handling rather than inside each handler.
 *
 * The handlers already validate the fields they read. Strictness is the part
 * that has to happen here: a field nobody reads still travels. `args` reaches
 * `summarizeToolInput`, which writes the task event, and an approval freezes it
 * verbatim — so a password or OAuth code the model was talked into emitting
 * would become durable state without a single handler ever touching it.
 */
export const parseEmailAccountToolArgs = (
  toolName: string,
  args: Record<string, unknown>,
): Record<string, unknown> => {
  const schema = EMAIL_ACCOUNT_TOOL_INPUT_SCHEMAS[
    toolName as keyof typeof EMAIL_ACCOUNT_TOOL_INPUT_SCHEMAS
  ]
  return schema ? schema.parse(args) : args
}

const ACCOUNT_REFERENCE_PROPERTIES = {
  accountId: {
    description: 'The exact accountId returned by email_account_list.',
    type: 'string',
  },
  accountKind: {
    description:
      'provider for a Google or Microsoft OAuth account; mailbox for a live IMAP/SMTP mailbox.',
    enum: ['provider', 'mailbox'],
    type: 'string',
  },
}

/**
 * Account lifecycle is deliberately separate from message access. These tools
 * act as the requesting person and mirror the settings routes; mailbox_search,
 * mailbox_read and mailbox_send remain independently grantable to agents.
 */
export const EMAIL_ACCOUNT_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: EMAIL_ACCOUNT_SYNC_SETTINGS_TOOL_ID, category: 'email-calendar', label: 'Manage Email Recovery Cadence',
    summary: 'Read or set recovery polling without changing incoming actions or access.',
    description: 'Mirror the account detail recovery interval. Omit pollIntervalMinutes to read; '
      + 'set an integer from 1 to 1440 minutes, or null to restore the ten-minute default. '
      + 'Returns saved, default and effective cadence and the canonical settings URL. '
      + 'Only the requesting current owner or selected-team manager may change it. '
      + 'Arrival events still wake immediately; this changes reconciliation only, never access, '
      + 'credentials, provider cursors, incoming actions or sending approval.',
    inputSchema: EmailAccountSyncSettingsInputSchema,
    parameters: { type: 'object', properties: { ...ACCOUNT_REFERENCE_PROPERTIES,
      pollIntervalMinutes: { type: ['integer', 'null'], minimum: 1, maximum: 1440,
        description: 'Omit to inspect; integer minutes to set; null resets to the default ten minutes.' },
    }, required: ['accountId', 'accountKind'] },
    personalAssistantOnly: true, requiresLiveRequester: true, safe: false,
  },
  {
    id: EMAIL_ACCOUNT_CLIENTS_ACCESS_TOOL_ID, category: 'email-calendar', label: 'Manage Email Clients Agent Roles',
    summary: 'Read or set a named agent’s existing Clients reply role.',
    description: 'Read Clients enrollment, current named-agent roles and eligible candidates for a shared mailbox '
      + 'the requesting person manages. Use accountId from email_account_list. Omit mode and allowed to inspect. '
      + 'With agentId, mode:on_request means Helps when asked, draft means Drafts for approval, '
      + 'and null removes that named agent. Ordinary email requires a person’s Send, including legacy auto rows. '
      + 'Only one draft/auto responder is allowed; a conflict names the existing responder and changes nobody. '
      + 'Changing an existing responder requires its exact agentId and explicit mode; never silently replace it. '
      + 'Legacy allowed:true adds only a helper and allowed:false removes only a helper, refusing responder changes. '
      + 'Does not enroll or activate a Clients account. Mailbox/tool grants remain separate. '
      + 'An enrolled incoming reader uses clients_list/read/reply and a signed clients_read receipt. '
      + 'Clients incoming mail uses Inbox resolving to none here, including inherit '
      + 'with Whole mailbox none. A selected generic Inbox reader receives mail instead and suppresses the Clients wake. '
      + 'Readback reports saved/effective Inbox actions; use email_account_actions_read/set only for an explicit '
      + 'routing choice, preserving other folder settings. This role tool never clears an incoming reader. '
      + 'Only a fresh server-bound customer-question answer wake may reply without a second Send. '
      + 'Private or project-channel sources outside the customer activity scope still require human approval '
      + 'after a colleague answers; sharing never waives disclosure review. '
      + 'questionChannelId explicitly selects one eligible bound project channel, or null disables questions. '
      + 'Readback lists the named agent’s questionChannels and clients_ask policy. Ensure clients_ask is enabled so a customer wake '
      + 'can post its exact question card there. Only a colleague’s explicit Share answer releases that submitted '
      + 'answer for this named customer and authorizes that exact reply without another Send; '
      + 'it never imports channel history or creates standing email permission. '
      + 'clients_ask is enabled by default for an eligible shared agent unless its policy disables it; '
      + 'use the returned agent Access/Tools doorway to resolve an explicit denial, never invent another grant. '
      + 'Generic mailbox, ticket or project-channel runs still need human approval; '
      + 'never use ordinary mailbox_send or mailbox_compose to bypass the Clients sender fence.',
    inputSchema: EmailAccountClientsAccessInputSchema,
    parameters: { type: 'object', required: ['accountId'], properties: {
      accountId: { type: 'string', description: 'The shared mailbox accountId, not the Clients endpoint ID.' },
      agentId: { type: 'string', description: 'Eligible shared agent ID; required to change or remove any named role.' },
      allowed: { type: 'boolean', description: 'Legacy helper-only control; cannot be combined with mode.' },
      mode: { type: ['string', 'null'], enum: ['on_request', 'draft', null],
        description: 'Explicit named-agent role, or null to remove it. No silent primary responder replacement.' },
      questionChannelId: { type: ['string', 'null'], description: 'Eligible bound project question channel ID, '
        + 'or null to disable. Requires agentId; omission preserves the target. Cannot combine with legacy allowed.' },
    } },
    personalAssistantOnly: true, requiresLiveRequester: true, safe: false,
  },
  {
    id: EMAIL_ACCOUNT_ACTIONS_READ_TOOL_ID, category: 'email-calendar', label: 'Read Incoming Mail Actions',
    summary: 'Read folder actions, folder IDs and eligible agents for an email account.',
    description: 'Read the same Incoming mail actions shown on the canonical email account detail. '
      + 'Returns the whole-mailbox default, exact folder IDs, folder exclusions, eligible agent IDs and settings URL. '
      + 'Use these IDs with email_account_actions_set; mailbox grants and mailbox tools are separate permissions.',
    inputSchema: EmailAccountReferenceToolInputSchema,
    parameters: { type: 'object', properties: ACCOUNT_REFERENCE_PROPERTIES, required: ['accountId', 'accountKind'] },
    personalAssistantOnly: true, safe: true,
  },
  {
    id: EMAIL_ACCOUNT_ACTIONS_SET_TOOL_ID, category: 'email-calendar', label: 'Set Incoming Mail Actions',
    summary: 'Save the whole-mailbox and per-folder incoming actions using existing grants.',
    description: 'Save the exact Incoming mail actions for an account the requesting person may manage. '
      + 'First read email_account_actions_read. settings replaces that selected team’s complete policy. '
      + 'defaultAction is none or an eligible agent UUID; the root cannot inherit. '
      + 'folderActions maps exact provider folder IDs to none, inherit or an eligible agent UUID. '
      + 'Sent, Spam and Trash default to no action but can be explicitly configured. '
      + 'Selecting an agent enables an incoming wake; it never grants mailbox access, tools or automatic sending. '
      + 'For Clients-enrolled support, inspect email_account_clients_access, grant Helps when asked '
      + 'and clients_list/read/reply tools; replies require signed clients_read receipts and clients_reply approval.',
    inputSchema: EmailAccountActionsSetInputSchema,
    parameters: { type: 'object', properties: { ...ACCOUNT_REFERENCE_PROPERTIES, settings: {
      type: 'object', additionalProperties: false, required: ['defaultAction', 'folderActions'], properties: {
        defaultAction: { type: 'string', description: 'none or an eligible agent UUID; never inherit.' },
        folderActions: { type: 'object', additionalProperties: { type: 'string' },
          description: 'Exact folder IDs mapped to none, inherit or an eligible agent UUID.' },
      },
    } }, required: ['accountId', 'accountKind', 'settings'] },
    personalAssistantOnly: true, requiresLiveRequester: true, safe: false,
  },
  {
    category: 'email-calendar',
    description:
      'List the email accounts the requesting person may manage in this organisation. '
      + 'Returns exact accountKind and accountId values for follow-up account actions, '
      + 'including personal Google/Microsoft connections and entitled IMAP/SMTP mailboxes.',
    id: EMAIL_ACCOUNT_LIST_TOOL_ID,
    inputSchema: EmailAccountListToolInputSchema,
    label: 'List Email Accounts',
    parameters: { properties: {}, type: 'object' },
    personalAssistantOnly: true,
    safe: true,
    summary: 'List manageable email accounts and their connection state.',
  },
  {
    category: 'email-calendar',
    description:
      'Show the requesting person the secure address-first Connect email flow in chat. '
      + 'The person enters credentials only in the protected form or provider OAuth page; '
      + 'never ask them to paste an email password or OAuth code into the conversation. '
      + 'Use it too when a person wants an address they connected for Clients as their own private email: '
      + 'the form recognises that address and offers it as their private mailbox without asking for its password.',
    id: EMAIL_ACCOUNT_CONNECT_TOOL_ID,
    inputSchema: EmailAccountConnectToolInputSchema,
    label: 'Connect Email Account',
    parameters: {
      properties: {
        scope: {
          description:
            'user for the requesting person’s account (default), or team for a shared mailbox.',
          enum: ['user', 'team'],
          type: 'string',
        },
      },
      type: 'object',
    },
    personalAssistantOnly: true,
    safe: false,
    summary: 'Open the secure email-account connection flow in chat.',
  },
  {
    category: 'email-calendar',
    description:
      'Check an email account the requesting person manages. A provider account queues '
      + 'the same initial or incremental sync as its settings card; an IMAP/SMTP mailbox '
      + 'tests both incoming access and outgoing authentication with its stored credential.',
    id: EMAIL_ACCOUNT_CHECK_TOOL_ID,
    inputSchema: EmailAccountReferenceToolInputSchema,
    label: 'Check Email Account',
    parameters: {
      properties: ACCOUNT_REFERENCE_PROPERTIES,
      required: ['accountKind', 'accountId'],
      type: 'object',
    },
    personalAssistantOnly: true,
    safe: false,
    summary: 'Check or refresh one connected email account.',
  },
  {
    category: 'email-calendar',
    description:
      'Disconnect one email account the requesting person manages. This removes the '
      + 'stored IMAP/SMTP credential, or revokes a provider grant when possible and '
      + 'always removes the local token. Requires human approval before it runs.',
    id: EMAIL_ACCOUNT_DISCONNECT_TOOL_ID,
    inputSchema: EmailAccountReferenceToolInputSchema,
    label: 'Disconnect Email Account',
    parameters: {
      properties: ACCOUNT_REFERENCE_PROPERTIES,
      required: ['accountKind', 'accountId'],
      type: 'object',
    },
    personalAssistantOnly: true,
    requiresApproval: true,
    safe: false,
    summary: 'Disconnect an email account after human approval.',
  },
  {
    category: 'email-calendar',
    description:
      'Grant or revoke one agent’s access to a connected IMAP/SMTP mailbox. This is the '
      + 'resource-level permission only: the agent also needs its mailbox_search, '
      + 'mailbox_read or mailbox_send tool grants for those actions. Clients-enrolled accounts cannot use ordinary '
      + 'mailbox_send: inspect email_account_clients_access for separate helper access and Clients reply tools.',
    id: EMAIL_ACCOUNT_AGENT_ACCESS_TOOL_ID,
    inputSchema: EmailAccountAgentAccessToolInputSchema,
    label: 'Manage Mailbox Agent Access',
    parameters: {
      properties: {
        accountId: {
          description: 'The mailbox accountId returned by email_account_list.',
          type: 'string',
        },
        agentId: {
          description:
            'The agent\'s id: the last path segment of its /admin/agents/<agentId> link from agent_list.',
          type: 'string',
        },
        allowed: {
          description: 'true to grant mailbox access; false to revoke it.',
          type: 'boolean',
        },
      },
      required: ['accountId', 'agentId', 'allowed'],
      type: 'object',
    },
    personalAssistantOnly: true,
    safe: false,
    summary: 'Grant or revoke one agent’s access to an IMAP/SMTP mailbox.',
  },
  {
    category: 'email-calendar',
    description:
      'Edit an IMAP/SMTP mailbox the requesting person manages, in place: rename it (label), or change its '
      + 'username, ports or transport security. Send only the fields to change. New sign-in settings are checked '
      + 'with the stored password before anything is saved, and a rename also renames its Clients channel. The '
      + 'address cannot be changed. Never ask for or accept a password: a new password, or moving the mailbox to '
      + 'another mail server, is done by the person in Edit at the returned settingsUrl. Google and Microsoft '
      + 'accounts have nothing to edit here.',
    id: EMAIL_ACCOUNT_UPDATE_TOOL_ID,
    inputSchema: EmailAccountUpdateToolInputSchema,
    label: 'Edit Email Account',
    parameters: {
      properties: {
        accountId: { description: 'The mailbox accountId returned by email_account_list.', type: 'string' },
        label: { description: 'A new name, up to 120 characters.', type: 'string' },
        username: { description: 'A new sign-in username.', type: 'string' },
        imapPort: { description: 'Incoming (IMAP) port.', maximum: 65535, minimum: 1, type: 'integer' },
        imapSecurity: { enum: ['tls', 'starttls'], type: 'string' },
        smtpPort: { description: 'Outgoing (SMTP) port.', maximum: 65535, minimum: 1, type: 'integer' },
        smtpSecurity: { enum: ['tls', 'starttls'], type: 'string' },
      },
      required: ['accountId'],
      type: 'object',
    },
    personalAssistantOnly: true,
    requiresLiveRequester: true,
    safe: false,
    summary: 'Rename a connected mailbox or change its username, ports or security.',
  },
]

/**
 * The PA/Designer mirror of the Clients services writer (docs/standards/clients-services.md).
 * It sits beside the Clients role tool but is not an email-account tool, so it is its own
 * family; its arguments are parsed strictly with the account tools (`parseEmailAccountToolArgs`).
 */
export const CLIENTS_SERVICE_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    // Deliberately not the `clients` category: a customer's wake holds that
    // whole category (`clientsReplyRunHolds`), and this is a manager's verb.
    id: CLIENTS_SERVICE_CONFIGURE_TOOL_ID, category: 'channels', label: 'Configure Clients Services',
    summary: 'Define, pause or delete what customers may ask a Clients channel to do.',
    description: 'Mirror a Clients channel’s Services section for the requesting person, who must manage the channel '
      + 'or be an organisation owner or admin. Without endpointId, read lists the channels they may configure; '
      + 'with it, read lists its services. save creates (omit serviceId) or replaces a service and bumps its '
      + 'revision; pause, resume and delete take serviceId. A service names plain steps, typed fields a customer '
      + 'supplies, and one capability: the team browser on exact https origins, named tools of one installed '
      + 'connector, or one Google calendar of the requester. effect act defaults to approval ask, read to '
      + 'automatic; automatic needs the channel’s manager grant. identity sender passes the customer’s observed '
      + 'address to the run; a website chat allows only none. Customers request services through their own '
      + 'tools; this never runs one. Delete is refused while a request is open; pause instead.',
    inputSchema: ClientsServiceConfigureInputSchema,
    parameters: { type: 'object', properties: {
      endpointId: { type: 'string', description: 'Clients channel ID; omit with read to list channels.' },
      action: { type: 'string', enum: ['read', 'save', 'pause', 'resume', 'delete'], description: 'Default read.' },
      serviceId: { type: 'string', description: 'The service to replace, pause, resume or delete.' },
      service: { type: 'object', description: 'The whole service, for save.', required: ['name', 'procedure',
        'fields', 'capability', 'effect', 'identity'], properties: {
        name: { type: 'string', description: 'One line, at most 80 characters, unique on the channel.' },
        procedure: { type: 'string', description: 'The steps the service run follows, at most 4000 characters.' },
        fields: { type: 'array', description: 'What the customer supplies; at most 20.', items: { type: 'object',
          required: ['name', 'type'], properties: {
            name: { type: 'string' }, required: { type: 'boolean' },
            type: { type: 'string', enum: ['date', 'time', 'integer', 'enum', 'text'] },
            options: { type: 'array', items: { type: 'string' }, description: 'enum only.' },
            maxLength: { type: 'integer', minimum: 1, maximum: 200, description: 'text only.' },
          } } },
        capability: { type: 'object', required: ['kind'], description: 'team_browser {origins}, connector '
          + '{instanceId, toolNames} or calendar {accountId, calendarId, operations: freebusy|create}.', properties: {
          kind: { type: 'string', enum: ['team_browser', 'connector', 'calendar'] },
          origins: { type: 'array', items: { type: 'string' } },
          instanceId: { type: 'string' }, toolNames: { type: 'array', items: { type: 'string' } },
          accountId: { type: 'string' }, calendarId: { type: 'string' },
          operations: { type: 'array', items: { type: 'string', enum: ['freebusy', 'create'] } },
        } },
        effect: { type: 'string', enum: ['read', 'act'] },
        identity: { type: 'string', enum: ['sender', 'none'] },
        approval: { type: 'string', enum: ['ask', 'automatic'] },
        limits: { type: 'object', properties: {
          perCustomerPerDay: { type: 'integer', minimum: 1, maximum: 20 },
          perEndpointPerHour: { type: 'integer', minimum: 1, maximum: 100 },
        } },
      } },
    } },
    personalAssistantOnly: true, requiresLiveRequester: true, safe: false,
  },
]
