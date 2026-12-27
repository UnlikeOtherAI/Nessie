import { randomUUID } from 'node:crypto'
import { EMAIL_SEND_MEDIA_GUIDANCE } from '@nessie/runtime'
import {
  COMMS_REPLY_ATTACHMENT_LIMIT, CommsEmailStartInputSchema, CommsReplyInputSchema, CommsReplyTranslationSourceSchema,
  SmsConversationStartInputSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { listClientsChannelDetails } from '../../services/comms/channels.js'
import { prepareCommsEmailDraft } from '../../services/comms/email-draft.js'
import { startHumanEmailConversation } from '../../services/comms/email-start.js'
import { sendHumanCommsReply } from '../../services/comms/reply.js'
import { startHumanSmsConversation } from '../../services/comms/sms-send.js'
import { emitAuditEvent } from '../../services/audit.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitClientsPerson } from './clients-person.js'

const IdempotencyKeySchema = z.string().uuid().optional()
  .describe('Any UUID; repeat it to retry the same send safely. One is made up when absent.')

const audited = async <Result extends object>(
  context: McpToolContext,
  kind: 'email' | 'reply' | 'sms',
  result: Result,
  metadata: Record<string, unknown>,
): Promise<Result> => {
  if ('error' in result) return result
  const messageId = (result as { messageId?: string | null }).messageId
  await emitAuditEvent(context.prisma, {
    action: 'comms.customer_message.sent',
    actorContext: context.actorContext,
    metadata: { ...metadata, kind },
    outcome: 'success',
    ...(messageId ? { resourceId: messageId } : {}),
    resourceType: 'comms_message',
  })
  return result
}

export const startClientsEmail = async (
  context: McpToolContext, input: Parameters<typeof startHumanEmailConversation>[2],
  authorizeMailbox?: () => Promise<boolean>,
) => {
  requireScope(context.scopes, 'clients_send')
  const clients = context.clients
  if (!clients) return CLIENTS_UNAVAILABLE
  const admitted = await admitClientsPerson(context, input.body)
  if ('error' in admitted) return admitted
  const started = await clientsCall(() => startHumanEmailConversation(
    {
      ...(authorizeMailbox ? { authorizeMailbox } : {}),
      encryptionSecret: clients.send.encryptionSecret,
      fileService: clients.send.fileService,
      personDisplays: context.personDisplays,
      prisma: context.prisma,
      publicAssetUrl: clients.outbox?.publicAssetUrl,
      sendMailbox: clients.outbox?.sendMailbox,
      threadTokenSecret: clients.send.threadTokenSecret,
      uoaIdentityDirectory: clients.outbox?.uoaIdentityDirectory,
    },
    admitted.actor,
    input,
  ))
  return audited(context, 'email', started, { endpointId: input.endpointId })
}

export const clientsChannelListTool: McpToolDefinition = {
  description:
    'List the team’s Clients channels — email accounts, SMS numbers, Facebook and Instagram pages, website '
    + 'chats — with sync health, reply status, permissions and your role on each. Use an email or SMS '
    + 'channel id with nessie_clients_message_start.',
  effect: 'read',
  inputSchema: {},
  title: 'List customer channels',
  name: 'nessie_clients_channel_list',
  run: async (context) => {
    requireScope(context.scopes, 'clients_read')
    return listClientsChannelDetails(context.prisma, context.actorContext)
  },
}

const StartChannel = z.enum(['email', 'sms'])

export const clientsSendTools = (): McpToolDefinition[] => [
  {
    description:
      'Draft an email reply with Nessie’s model, from the conversation’s history and an optional starting '
      + 'text. Nothing is sent: pass the draft to nessie_clients_reply_send, after showing it to the person. '
      + 'Email streams only.' + EMAIL_SEND_MEDIA_GUIDANCE,
    effect: 'write',
    inputSchema: {
      body: z.string().max(100_000).optional().describe('Words to start from.'),
      conversationId: z.string().uuid(),
      expectedRevision: z.number().int().positive(),
      expectedSendFenceRevision: z.number().int().positive(),
      inReplyToMessageId: z.string().uuid().describe('The stream’s `latestCustomerMessageId`.'),
      streamId: z.string().uuid(),
    },
    title: 'Draft an email reply',
    name: 'nessie_clients_reply_draft',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      return clientsCall(() => prepareCommsEmailDraft(
        { modelClient: clients.modelClient, prisma: context.prisma },
        context.actorContext,
        input.conversationId as string,
        {
          body: (input.body as string | undefined) ?? '',
          expectedRevision: input.expectedRevision as number,
          expectedSendFenceRevision: input.expectedSendFenceRevision as number,
          inReplyToMessageId: input.inReplyToMessageId as string,
          streamId: input.streamId as string,
        },
      ))
    },
  },
  {
    description:
      'Send a reply to a customer, as this account, on the conversation’s stream — email, SMS, Facebook, '
      + 'Instagram or website chat. It answers the stream’s latest customer message and needs the revisions '
      + 'from nessie_clients_conversation_get; it is refused if the conversation moved on, is not assigned '
      + 'to this account (claim it first), or the channel cannot send. For email and Facebook, pass your own '
      + 'attachment IDs from nessie_clients_file_upload.'
      + EMAIL_SEND_MEDIA_GUIDANCE,
    effect: 'write',
    openWorld: true,
    inputSchema: {
      attachmentIds: z.array(z.string().uuid()).max(COMMS_REPLY_ATTACHMENT_LIMIT).optional(),
      body: z.string().max(100_000),
      conversationId: z.string().uuid(),
      expectedRevision: z.number().int().positive(),
      expectedSendFenceRevision: z.number().int().positive(),
      idempotencyKey: IdempotencyKeySchema,
      inReplyToMessageId: z.string().uuid().describe('The stream’s `latestCustomerMessageId`.'),
      streamId: z.string().uuid(),
      translationSource: CommsReplyTranslationSourceSchema.optional()
        .describe('For a translated reply, pass the original body and the source and target language tags. Use the translated text as body.'),
    },
    title: 'Send a reply to a customer',
    name: 'nessie_clients_reply_send',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_send')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const { conversationId, ...fields } = input
      const reply = CommsReplyInputSchema.safeParse({
        ...fields, idempotencyKey: fields.idempotencyKey ?? randomUUID(),
      })
      if (!reply.success) return { code: 'VALIDATION_ERROR', error: reply.error.issues[0]!.message }
      const admitted = await admitClientsPerson(context, reply.data.body)
      if ('error' in admitted) return admitted
      const sent = await clientsCall(() => sendHumanCommsReply(
        {
          ...clients.send, prisma: context.prisma, publicAssetUrl: clients.outbox?.publicAssetUrl,
          personDisplays: context.personDisplays,
          uoaIdentityDirectory: clients.outbox?.uoaIdentityDirectory,
          assuranceResolver: clients.outbox?.uoaAssuranceResolver,
          ...(clients.outbox ? { realtime: clients.outbox } : {}),
        },
        admitted.actor,
        conversationId as string,
        reply.data,
      ))
      return audited(context, 'reply', sent, { conversationId, streamId: input.streamId })
    },
  },
  {
    description:
      'Start a new customer conversation by email (`channel: "email"` with `endpointId`, `to`, `subject`, `body`, '
      + 'optional `attachmentIds`) or SMS (`channel: "sms"` with `endpointId`, `to`, `body`; spends team SMS credit). '
      + 'Use attachmentIds from nessie_clients_file_upload. Find sending channels with nessie_clients_channel_list.'
      + EMAIL_SEND_MEDIA_GUIDANCE,
    effect: 'write',
    openWorld: true,
    inputSchema: {
      channel: StartChannel,
      endpointId: CommsEmailStartInputSchema.shape.endpointId,
      to: z.string().min(1).max(320).describe('Recipient email address (for email) or E.164 phone number (for sms).'),
      body: CommsEmailStartInputSchema.shape.body,
      subject: CommsEmailStartInputSchema.shape.subject.optional().describe('Required for channel email.'),
      attachmentIds: CommsEmailStartInputSchema.shape.attachmentIds,
      idempotencyKey: IdempotencyKeySchema,
    },
    title: 'Start an email or SMS conversation with a customer',
    name: 'nessie_clients_message_start',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_send')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const channel = StartChannel.parse(input.channel)
      if (channel === 'email') {
        const email = CommsEmailStartInputSchema.safeParse({
          attachmentIds: input.attachmentIds,
          body: input.body,
          endpointId: input.endpointId,
          subject: input.subject,
          to: input.to,
          idempotencyKey: input.idempotencyKey ?? randomUUID(),
        })
        if (!email.success) return { code: 'VALIDATION_ERROR', error: email.error.issues[0]!.message }
        return startClientsEmail(context, email.data)
      }
      const sms = SmsConversationStartInputSchema.safeParse({
        body: input.body,
        endpointId: input.endpointId,
        to: input.to,
        idempotencyKey: input.idempotencyKey ?? randomUUID(),
      })
      if (!sms.success) return { code: 'VALIDATION_ERROR', error: sms.error.issues[0]!.message }
      const started = await clientsCall(() => startHumanSmsConversation(
        { prisma: context.prisma, sms: clients.send.sms },
        context.actorContext,
        sms.data,
      ))
      return audited(context, 'sms', started, { endpointId: input.endpointId })
    },
  },
]
