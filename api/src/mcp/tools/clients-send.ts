import { randomUUID } from 'node:crypto'
import { CommsEmailStartInputSchema, SmsConversationStartInputSchema } from '@nessie/schemas'
import { z } from 'zod'

import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { prepareCommsEmailDraft } from '../../services/comms/email-draft.js'
import { startHumanEmailConversation } from '../../services/comms/email-start.js'
import { sendHumanCommsReply } from '../../services/comms/reply.js'
import { startHumanSmsConversation } from '../../services/comms/sms-send.js'
import { emitAuditEvent } from '../../services/audit.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/**
 * Messaging a customer, as the person — a reply on any channel, a first email
 * or a first text. `clients_send` is its own permission, never granted unless
 * the person ticks it on the approval screen: everything else here stays
 * inside Nessie, and this reaches somebody outside it.
 *
 * Each send is the inbox's own (`sendHumanCommsReply`,
 * `startHumanEmailConversation`, `startHumanSmsConversation`), so it needs
 * exactly what the person's Send needs: the conversation assigned to them,
 * a responder grant on the channel, the reply to the customer's latest
 * message, the revisions they read. A program is never Meta's human agent
 * (`McpClientsRuntime`). Files are not sent from here: a reply's attachments
 * are a person's own uploads.
 *
 * Each send is also audited under the program's credential, because the
 * message itself is authored as the person.
 */

const IdempotencyKeySchema = z.string().uuid().optional()
  .describe('Any UUID; repeat it to retry the same send safely. One is made up when absent.')

/** A message reached a customer: recorded under the program's credential, which the message does not carry. */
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

export const clientsSendTools = (): McpToolDefinition[] => [
  {
    description:
      'List the team’s Clients channels — email accounts, SMS numbers, Facebook and Instagram pages, website '
      + 'chats — and this account’s role on each (`responder` or `manager` can send). Use an email or SMS '
      + 'channel id with nessie_clients_email_start or nessie_clients_sms_start.',
    effect: 'read',
    inputSchema: {},
    title: 'List customer channels',
    name: 'nessie_clients_channel_list',
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const teamIds = await visibleCommsTeamIds(context.prisma, context.actorContext)
      const endpoints = await context.prisma.commsEndpoint.findMany({
        orderBy: { label: 'asc' },
        select: {
          address: true,
          grants: { select: { role: true }, where: { userId: context.actorContext.actor.actorId } },
          id: true,
          label: true,
          provider: true,
          status: true,
        },
        where: { organizationId: context.actorContext.tenant.organizationId, teamId: { in: teamIds } },
      })
      return {
        channels: endpoints.map(({ grants, ...endpoint }) => ({ ...endpoint, role: grants[0]?.role ?? null })),
      }
    },
  },
  {
    description:
      'Draft an email reply with Nessie’s model, from the conversation’s history and an optional starting '
      + 'text. Nothing is sent: pass the draft to nessie_clients_reply_send, after showing it to the person. '
      + 'Email streams only.',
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
      + 'to this account (claim it first), or the channel cannot send. The customer receives it.',
    effect: 'write',
    inputSchema: {
      body: z.string().trim().min(1).max(100_000),
      conversationId: z.string().uuid(),
      expectedRevision: z.number().int().positive(),
      expectedSendFenceRevision: z.number().int().positive(),
      idempotencyKey: IdempotencyKeySchema,
      inReplyToMessageId: z.string().uuid().describe('The stream’s `latestCustomerMessageId`.'),
      streamId: z.string().uuid(),
    },
    title: 'Send a reply to a customer',
    name: 'nessie_clients_reply_send',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_send')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const conversationId = input.conversationId as string
      const sent = await clientsCall(() => sendHumanCommsReply(
        { ...clients.send, prisma: context.prisma },
        context.actorContext,
        conversationId,
        {
          attachmentIds: [],
          body: input.body as string,
          expectedRevision: input.expectedRevision as number,
          expectedSendFenceRevision: input.expectedSendFenceRevision as number,
          idempotencyKey: (input.idempotencyKey as string | undefined) ?? randomUUID(),
          inReplyToMessageId: input.inReplyToMessageId as string,
          streamId: input.streamId as string,
        },
      ))
      return audited(context, 'reply', sent, { conversationId, streamId: input.streamId })
    },
  },
  {
    description:
      'Email a customer first, from one of the team’s email channels (nessie_clients_channel_list), as this '
      + 'account. It opens a new conversation. The customer receives it.',
    effect: 'write',
    // The inbox's own fields, so a first email is checked exactly as the person's is.
    inputSchema: {
      body: CommsEmailStartInputSchema.shape.body,
      endpointId: CommsEmailStartInputSchema.shape.endpointId,
      idempotencyKey: IdempotencyKeySchema,
      subject: CommsEmailStartInputSchema.shape.subject,
      to: CommsEmailStartInputSchema.shape.to,
    },
    title: 'Email a customer',
    name: 'nessie_clients_email_start',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_send')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const started = await clientsCall(() => startHumanEmailConversation(
        {
          encryptionSecret: clients.send.encryptionSecret,
          fileService: clients.send.fileService,
          prisma: context.prisma,
          threadTokenSecret: clients.send.threadTokenSecret,
        },
        context.actorContext,
        {
          attachmentIds: [],
          body: input.body as string,
          endpointId: input.endpointId as string,
          idempotencyKey: (input.idempotencyKey as string | undefined) ?? randomUUID(),
          subject: input.subject as z.infer<typeof CommsEmailStartInputSchema>['subject'],
          to: input.to as z.infer<typeof CommsEmailStartInputSchema>['to'],
        },
      ))
      return audited(context, 'email', started, { endpointId: input.endpointId })
    },
  },
  {
    description:
      'Text a customer first, from one of the team’s SMS numbers (nessie_clients_channel_list), as this '
      + 'account. It spends the team’s SMS credit. If the number already has a conversation on that channel, '
      + 'nothing is sent and that conversation is returned.',
    effect: 'write',
    inputSchema: {
      body: SmsConversationStartInputSchema.shape.body,
      endpointId: SmsConversationStartInputSchema.shape.endpointId,
      idempotencyKey: IdempotencyKeySchema,
      to: SmsConversationStartInputSchema.shape.to.describe('The phone number, in international format.'),
    },
    title: 'Text a customer',
    name: 'nessie_clients_sms_start',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_send')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const started = await clientsCall(() => startHumanSmsConversation(
        { prisma: context.prisma, sms: clients.send.sms },
        context.actorContext,
        {
          body: input.body as string,
          endpointId: input.endpointId as string,
          idempotencyKey: (input.idempotencyKey as string | undefined) ?? randomUUID(),
          to: input.to as string,
        },
      ))
      return audited(context, 'sms', started, { endpointId: input.endpointId })
    },
  },
]
