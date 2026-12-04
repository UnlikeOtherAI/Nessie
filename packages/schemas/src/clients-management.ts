import { z } from 'zod'
import { CrmWatchWriteSchema } from './crm-record-watch.js'
import { CLIENTS_CRM_READ_TOOL_ID, CLIENTS_CRM_RECORD_WRITE_TOOL_ID, CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID,
  ClientsCrmReadInputSchema, ClientsCrmRecordWriteInputSchema,
  ClientsCrmSchemaWriteInputSchema } from './clients-crm-management.js'
import { CrmProfileAdvanceSchema, CrmProfileInstallSchema, CrmProfileMappingWriteSchema,
  CrmProfileReviewSchema } from './clients-profile-actions.js'
import { OutreachBatchCreateSchema, OutreachBatchListQuerySchema, OutreachBatchReviewSchema,
  OutreachBatchUpdateSchema, OutreachRecipientQuerySchema, OutreachSettingsUpdateSchema,
} from './outreach.js'
import { UpdateMailboxConnectionProgramInputSchema } from './mailbox-connections.js'
import { MessageTemplateCreateSchema, MessageTemplateListQuerySchema, MessageTemplateUpdateSchema,
  MessageTemplateVariantTranslateSchema, MessageTemplateVariantWriteSchema,
  OutreachWhatsAppSubmitSchema } from './outreach-templates.js'

export const CLIENTS_OUTREACH_MANAGE_TOOL_ID = 'clients_outreach_manage'
export const CLIENTS_EMAIL_ACCOUNT_MANAGE_TOOL_ID = 'clients_email_account_manage'
export const CLIENTS_WORKSPACE_READ_TOOL_ID = 'clients_workspace_read'
export const CLIENTS_WORKSPACE_CHANGE_TOOL_ID = 'clients_workspace_change'
export const CLIENTS_CRM_WATCH_TOOL_ID = 'clients_crm_watch'
export const CLIENTS_TEMPLATE_MANAGE_TOOL_ID = 'clients_template_manage'
export const CLIENTS_CRM_PROFILE_READ_TOOL_ID = 'clients_crm_profile_read'
export const CLIENTS_CRM_PROFILE_WRITE_TOOL_ID = 'clients_crm_profile_write'
export const CLIENTS_OUTREACH_READ_TOOL_ID = 'clients_outreach_read'
const Id = z.string().uuid()

/**
 * The API's refusal of a person a scheduled run carries for a Clients read:
 * their sign-in no longer authorizes it, so only they can fix it. The worker
 * fails the run once on it and moves the run's trigger to
 * `needs_reauthorization`.
 */
export const CLIENTS_CARRIED_PERSON_REFUSED = 'CLIENTS_CARRIED_PERSON_REFUSED'

/**
 * What an agent reads of Clients › Outreach on the channels it was added to:
 * the batches, one batch, who it went to, and the team's sending settings.
 * Reads only; preparing and sending stay with `clients_outreach_manage` and
 * `clients_batch_propose`.
 */
export const ClientsOutreachReadInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('batch_list'), query: OutreachBatchListQuerySchema.optional() }).strict(),
  z.object({ action: z.literal('batch_get'), batchId: Id }).strict(),
  z.object({ action: z.literal('recipients_list'), batchId: Id,
    query: OutreachRecipientQuerySchema.optional() }).strict(),
  z.object({ action: z.literal('settings_get') }).strict(),
])
export type ClientsOutreachReadInput = z.infer<typeof ClientsOutreachReadInputSchema>

const OutboxDraftIds = z.array(Id).min(1).max(50)
const ReviewedDrafts = z.array(z.object({ itemId: Id, expectedRevision: z.number().int().nonnegative() }).strict())
  .min(1).max(50).refine(rows => new Set(rows.map(row => row.itemId)).size === rows.length, 'Choose each draft once')

/** Preparation and reporting only. Sending keeps its existing person-approved pathway. */
export const ClientsOutreachManageInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('outbox_senders') }).strict(),
  z.object({ action: z.literal('outbox_drafts'), ids: OutboxDraftIds.optional(), after: Id.optional() }).strict(),
  z.object({ action: z.literal('outbox_set_sender'), senderEndpointId: Id, drafts: ReviewedDrafts,
    signature: z.string().trim().min(1).max(4000).optional(),
    previousSignature: z.string().trim().min(1).max(4000).optional() }).strict(),
  z.object({ action: z.literal('channels_list') }).strict(),
  z.object({ action: z.literal('contact_lists') }).strict(),
  z.object({ action: z.literal('batch_list'), query: OutreachBatchListQuerySchema.optional() }).strict(),
  z.object({ action: z.literal('batch_get'), batchId: Id }).strict(),
  z.object({ action: z.literal('batch_create'), batch: OutreachBatchCreateSchema }).strict(),
  z.object({ action: z.literal('batch_update'), batchId: Id, patch: OutreachBatchUpdateSchema }).strict(),
  z.object({ action: z.literal('batch_review'), batchId: Id, review: OutreachBatchReviewSchema.optional() }).strict(),
  z.object({ action: z.literal('batch_cancel'), batchId: Id }).strict(),
  z.object({ action: z.literal('recipients_list'), batchId: Id,
    query: OutreachRecipientQuerySchema.optional() }).strict(),
  z.object({ action: z.literal('settings_get') }).strict(),
  z.object({ action: z.literal('settings_update'), patch: OutreachSettingsUpdateSchema }).strict(),
])
export const ClientsTemplateManageInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('template_list'), query: MessageTemplateListQuerySchema.optional() }).strict(),
  z.object({ action: z.literal('template_get'), templateId: Id }).strict(),
  z.object({ action: z.literal('template_create'), template: MessageTemplateCreateSchema }).strict(),
  z.object({ action: z.literal('template_update'), templateId: Id, patch: MessageTemplateUpdateSchema }).strict(),
  z.object({ action: z.literal('variant_save'), templateId: Id, variant: MessageTemplateVariantWriteSchema }).strict(),
  z.object({ action: z.literal('variant_translate'), templateId: Id,
    translation: MessageTemplateVariantTranslateSchema }).strict(),
  z.object({ action: z.literal('whatsapp_submit'), templateId: Id, variantId: Id,
    submission: OutreachWhatsAppSubmitSchema }).strict(),
])
/**
 * Connected email accounts, as the account page's Edit offers them. A password
 * and a mail server are typed by the person and are never arguments, so
 * `changes` is the program schema: name, username, ports and transport.
 */
export const ClientsEmailAccountManageInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('account_list') }).strict(),
  z.object({ action: z.literal('account_get'), mailboxConnectionId: Id }).strict(),
  z.object({ action: z.literal('account_update'), mailboxConnectionId: Id,
    changes: UpdateMailboxConnectionProgramInputSchema }).strict(),
])
/**
 * The rest of Clients, through the tools the paired MCP server already has:
 * each one an adapter over the function a person's click calls. An agent finds
 * a tool, reads its schema and runs it by name, so a Clients action gains an
 * agent the day it gains an MCP tool. Sending is not here: `clients_send` is
 * never among the scopes these run with.
 */
const WorkspaceToolName = z.string().min(1).max(120)
export const ClientsWorkspaceReadInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('tools_list'), section: z.string().min(1).max(60).optional() }).strict(),
  z.object({ action: z.literal('tools_describe'), names: z.array(WorkspaceToolName).min(1).max(8) }).strict(),
  z.object({ action: z.literal('tool_read'), name: WorkspaceToolName,
    arguments: z.record(z.unknown()).optional() }).strict(),
])
/** A change or a removal, each shown to the person and approved before it runs. */
export const ClientsWorkspaceChangeInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('tool_write'), name: WorkspaceToolName,
    arguments: z.record(z.unknown()).optional() }).strict(),
  z.object({ action: z.literal('tool_delete'), name: WorkspaceToolName,
    arguments: z.record(z.unknown()).optional() }).strict(),
])
export const ClientsCrmProfileReadInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('catalog') }).strict(),
  z.object({ action: z.literal('status') }).strict(),
  z.object({ action: z.literal('review'), review: CrmProfileReviewSchema.optional() }).strict(),
])
export const ClientsCrmProfileWriteInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('install'), installation: CrmProfileInstallSchema }).strict(),
  z.object({ action: z.literal('mapping'), mapping: CrmProfileMappingWriteSchema }).strict(),
  z.object({ action: z.literal('advance'), advance: CrmProfileAdvanceSchema.extend({
    acceptContinuation: z.literal(false).optional(),
  }) }).strict(),
])
export const ClientsCrmWatchInputSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('targets'), recordId: Id }).strict(),
  z.object({ action: z.literal('read'), recordId: Id }).strict(),
  z.object({ action: z.literal('save'), recordId: Id, watch: CrmWatchWriteSchema }).strict(),
])
export const ClientsManagementOperationSchema = z.object({ operation: z.literal('client_management'),
  management: z.discriminatedUnion('tool', [
    z.object({ tool: z.literal(CLIENTS_OUTREACH_MANAGE_TOOL_ID), input: ClientsOutreachManageInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_TEMPLATE_MANAGE_TOOL_ID), input: ClientsTemplateManageInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_EMAIL_ACCOUNT_MANAGE_TOOL_ID),
      input: ClientsEmailAccountManageInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_WORKSPACE_READ_TOOL_ID), input: ClientsWorkspaceReadInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_WORKSPACE_CHANGE_TOOL_ID),
      input: ClientsWorkspaceChangeInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_CRM_WATCH_TOOL_ID), input: ClientsCrmWatchInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_CRM_PROFILE_READ_TOOL_ID), input: ClientsCrmProfileReadInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_CRM_PROFILE_WRITE_TOOL_ID), input: ClientsCrmProfileWriteInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_CRM_READ_TOOL_ID), input: ClientsCrmReadInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_CRM_RECORD_WRITE_TOOL_ID), input: ClientsCrmRecordWriteInputSchema }).strict(),
    z.object({ tool: z.literal(CLIENTS_CRM_SCHEMA_WRITE_TOOL_ID), input: ClientsCrmSchemaWriteInputSchema }).strict(),
  ]),
}).strict()
export type ClientsManagementOperation = z.infer<typeof ClientsManagementOperationSchema>

const READ_ACTIONS: readonly string[] = [
  'channels_list', 'contact_lists', 'batch_list', 'batch_get', 'recipients_list', 'settings_get',
  'template_list', 'template_get', 'outbox_senders', 'outbox_drafts',
]
export const clientsOutreachActionWrites = (action: z.infer<typeof ClientsOutreachManageInputSchema>['action']
  | z.infer<typeof ClientsTemplateManageInputSchema>['action']) => !READ_ACTIONS.includes(action)
