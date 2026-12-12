import { EMAIL_SEND_MEDIA_GUIDANCE } from './builtin-email-media-guidance.js'
import { z } from 'zod'
import { EmailTriggerReplyRequestSchema, EmailTriggerReplyInputSchema } from '@nessie/schemas'
import type { BuiltinToolDefinition } from './builtin-tools-types.js'

const TriggerSchema = z.object({ triggerId: z.string().uuid() }).strict()
const RequestSchema = TriggerSchema.extend(EmailTriggerReplyRequestSchema.shape).strict()
const RevokeSchema = TriggerSchema.extend({ consentId: z.string().uuid() }).strict()
const trigger = { triggerId: { type: 'string', description: 'The saved Email received trigger ID.' } }
const common = { category: 'email-calendar' as const, personalAssistantOnly: true, requiresLiveRequester: true,
  parameters: { type: 'object' as const, required: ['triggerId'], properties: trigger } }

export const EMAIL_TRIGGER_REPLY_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  { ...common, id: 'email_trigger_reply_permission_read', label: 'Read Automatic Reply Permission', safe: true,
    summary: 'Read this owner’s exact email trigger reply permission.', inputSchema: TriggerSchema,
    description: 'Inspect pending, active, expired or stopped permission for the requesting owner’s saved '
      + 'Email received trigger. Only their own private PA or Agent Designer conversation can inspect it. '
      + 'Permission is separate from routing and from ordinary Gmail human Send approval.' },
  { ...common, id: 'email_trigger_reply_permission_request', label: 'Request Automatic Replies', safe: false,
    summary: 'Prepare an exact sender-scoped reply permission for owner review.', inputSchema: RequestSchema,
    description: 'Request permission for the saved email trigger’s selected registered correspondent. '
      + 'senderAccount is the Only reply to account, never the From account. Replies use the receiving owner’s '
      + 'account, only its original received message/thread, with no CC/BCC or new emails. Optional projectId '
      + 'asks the owner to allow updates using that selected project. This only creates a pending request '
      + 'and delivers one review card; do not repeat it in separate prose. Its Review link only opens the '
      + 'owner review page, never approves or answers the request. The agent cannot approve it. Permission expires or stops when the '
      + 'owner revokes it, source/authorizer/instructions change, or access is lost.',
    parameters: { type: 'object', required: ['triggerId', 'senderAccount'], properties: { ...trigger,
      senderAccount: { type: 'object', properties: { kind: { enum: ['mailbox', 'provider'] }, id: { type: 'string' } },
        required: ['kind', 'id'] }, projectId: { type: 'string' } } } },
  { ...common, id: 'email_trigger_reply_permission_revoke', label: 'Stop Automatic Replies', safe: false,
    summary: 'Stop this owner’s permission for the exact email trigger.', inputSchema: RevokeSchema,
    description: 'Revoke a permission belonging to the requesting owner, including after the trigger was edited. '
      + 'Does not remove the trigger or its history, change incoming actions or revoke unrelated permissions.',
    parameters: { type: 'object', required: ['triggerId', 'consentId'], properties: {
      ...trigger, consentId: { type: 'string' } } } },
  { id: 'email_trigger_reply', category: 'email-calendar', label: 'Reply to This Email Arrival', safe: false,
    personalAssistantOnly: true, requiresExplicitGrant: true, inputSchema: EmailTriggerReplyInputSchema,
    summary: 'Reply once to the exact arrival under the owner’s approved sender scope.',
    description: 'Only an unattended private PA Email received run with currently approved permission may use '
      + 'this. First read the exact delivered arrival; decide from its meaning whether a reply is needed and '
      + 'follow the saved instructions. Supply the received IMAP UID, UIDVALIDITY and folder, or native '
      + 'messageId and threadId, plus your reply text. The server derives the original thread, From and pinned '
      + 'To recipient. No subject, recipient, forwarding, attachment, CC/BCC or initiated mail is allowed. '
      + 'Other arrivals, manual runs and interactive turns cannot borrow permission. Ordinary sends keep '
      + 'their existing approval rules. Remain silent when there is no actionable result.' + EMAIL_SEND_MEDIA_GUIDANCE,
    parameters: { type: 'object', required: ['text', 'message'], properties: {
      text: { type: 'string' }, message: { type: 'object', properties: {
        kind: { enum: ['mailbox', 'provider'] }, uid: { type: 'integer' }, uidValidity: { type: 'integer' },
        folder: { type: 'string' }, messageId: { type: 'string' }, threadId: { type: 'string' },
      }, required: ['kind'] } } } },
]

export const isEmailTriggerReplyTool = (id: string): boolean =>
  EMAIL_TRIGGER_REPLY_TOOL_DEFINITIONS.some(tool => tool.id === id)
export const parseEmailTriggerReplyToolArgs = (id: string, args: unknown): Record<string, unknown> => {
  const definition = EMAIL_TRIGGER_REPLY_TOOL_DEFINITIONS.find(tool => tool.id === id)
  if (!definition?.inputSchema) throw new Error('Unknown email reply tool')
  return definition.inputSchema.parse(args) as Record<string, unknown>
}
