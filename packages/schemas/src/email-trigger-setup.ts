import { z } from 'zod'
import { AgentTriggerRecordSchema, TriggerConversationChoiceSchema } from './team-records.js'
import { MailAutomationActionSchema, MailAutomationDefaultActionSchema } from './mail-automation-settings.js'

/** A registered account reference; never an address or a credential supplied by a model. */
export const EmailTriggerAccountRefSchema = z.object({
  kind: z.enum(['mailbox', 'provider']), id: z.string().uuid(),
}).strict()
export type EmailTriggerAccountRef = z.infer<typeof EmailTriggerAccountRefSchema>

/** Stamped by canonical setup, and public so the trigger editor can restore its choices. */
export const EmailTriggerSourceSchema = z.object({
  version: z.literal(1), account: EmailTriggerAccountRefSchema,
  /** The allowed correspondent. Replies go back to that sender; From is the watched account. */
  senderAccount: EmailTriggerAccountRefSchema.optional(),
}).strict()
export type EmailTriggerSource = z.infer<typeof EmailTriggerSourceSchema>

export const EmailTriggerReplyBehaviorSchema = z.enum(['review', 'draft', 'automatic'])
export const EmailTriggerSetupSchema = z.object({
  account: EmailTriggerAccountRefSchema,
  senderAccount: EmailTriggerAccountRefSchema.optional(),
  replyBehavior: EmailTriggerReplyBehaviorSchema.default('review'),
  name: z.string().trim().min(1).max(200),
  instructions: z.string().trim().max(10000).default(''),
  targetChannelId: z.string().uuid().optional(),
  targetThreadId: z.string().uuid().optional(),
  // Where a new watch reports in an agent DM; `own` unless a thread is named.
  conversation: TriggerConversationChoiceSchema.optional(),
}).strict()
export type EmailTriggerSetup = z.infer<typeof EmailTriggerSetupSchema>

/** Derived from a real Clients responder role; this is not an AgentTrigger record. */
export const ClientsEmailTriggerSourceSchema = z.object({
  source: z.literal('clients_email'), endpointId: z.string().uuid(), agentId: z.string().uuid(),
  accountId: z.string().uuid(), label: z.string(), mode: z.enum(['draft', 'auto']),
  status: z.enum(['active', 'read_only']), settingsUrl: z.string(),
  receivesInbox: z.boolean(), triggerId: z.string().uuid().optional(),
})
export type ClientsEmailTriggerSource = z.infer<typeof ClientsEmailTriggerSourceSchema>

export const EmailTriggerIncomingActionsSchema = z.object({
  defaultAction: MailAutomationDefaultActionSchema, inboxFolderAction: MailAutomationActionSchema,
  inboxEffectiveAction: MailAutomationActionSchema, inboxReaderHasTrigger: z.boolean(),
  inboxFolderId: z.string().optional(),
  inboxReaderAgentIds: z.array(z.string().uuid()).optional(),
})
export const EmailTriggerSetupResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('trigger'), trigger: AgentTriggerRecordSchema,
    incomingMailActions: EmailTriggerIncomingActionsSchema }),
  z.object({ kind: z.literal('clients'), source: ClientsEmailTriggerSourceSchema,
    incomingMailActions: EmailTriggerIncomingActionsSchema }),
])
export type EmailTriggerSetupResult = z.infer<typeof EmailTriggerSetupResultSchema>

export const EmailTriggerSetupOptionsSchema = z.object({
  accounts: z.array(z.object({
    account: EmailTriggerAccountRefSchema, label: z.string(), personal: z.boolean(),
    readerEligible: z.boolean(), automaticReplyEligible: z.boolean(), clientsEndpointId: z.string().uuid().optional(),
    currentReader: z.object({ agentId: z.string().uuid(), name: z.string() }).optional(),
    clientsResponder: z.object({ agentId: z.string().uuid(), name: z.string(), mode: z.enum(['draft', 'auto']) }).optional(),
    explicitFolderCount: z.number().int().min(0),
    incomingMailActions: EmailTriggerIncomingActionsSchema,
  })),
  correspondents: z.array(z.object({ account: EmailTriggerAccountRefSchema, label: z.string() })),
})
export type EmailTriggerSetupOptions = z.infer<typeof EmailTriggerSetupOptionsSchema>
