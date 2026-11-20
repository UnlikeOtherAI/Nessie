import { ConnectedMailComposeInputSchema, OutboxListQuerySchema, OutboxViewSchema } from '@nessie/schemas'
import {
  listOutboxEmailSenders, listOutboxItems, OutboxError, updateOutboxItemMessage, type OutboxScope,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../services/audit.js'
import {
  outboxItemViews, readOutboxItem, scheduleOutboxItemSend, sendOutboxItemNow,
} from '../../services/comms/outbox.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/**
 * Clients › Outbox, for a program working as the person: one list of the
 * selected team's prepared messages, through the person's own list function
 * (`listOutboxItems`) and item view, so it holds what Clients › Outbox shows
 * them. Email addressing edits and sends use the same revision and mailbox
 * checks as the review screen.
 */
const emailItem = {
  itemId: z.string().uuid().describe('The draft id from nessie_clients_outbox_list.'),
  expectedRevision: z.number().int().nonnegative().describe('The revision you reviewed.'),
}
const updateEmail = z.object({
  ...emailItem,
  endpointId: z.string().uuid().optional().describe('A mailbox id from nessie_clients_outbox_email_senders.'),
  to: ConnectedMailComposeInputSchema.shape.to.optional().describe('Replace the To list. Omit to keep it.'),
  cc: ConnectedMailComposeInputSchema.shape.cc.describe('Replace Cc. Pass [] to clear it, or omit to keep it.'),
})
const sendEmail = z.object({
  ...emailItem,
  sendAt: z.string().datetime({ offset: true }).optional().describe('ISO timestamp to schedule. Omit to send now.'),
})

const withEmail = async <T>(
  context: McpToolContext, itemId: string,
  run: (input: {
    scope: OutboxScope
    item: Awaited<ReturnType<typeof readOutboxItem>>
    personDisplays: NonNullable<McpToolContext['personDisplays']>
  }) => Promise<T>,
) => {
  const { actorContext, personDisplays, prisma } = context
  if (!personDisplays) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    const scope = await newsletterScope(prisma, actorContext)
    if (!scope) return NOT_IN_CLIENTS
    const item = await readOutboxItem({ personDisplays, prisma }, actorContext, scope, itemId)
    if (item.channel !== 'email') throw new OutboxError('OUTBOX_CHANNEL_UNSUPPORTED', 'This draft is not an email')
    return run({ item, personDisplays, scope })
  })
}

export const clientsOutboxTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_outbox_list', title: 'List Outbox messages', effect: 'read',
    description: 'List one Clients › Outbox list in the selected team: to_review (the default), scheduled, '
      + 'with_agent (sent back to the agent with a note), sent or skipped. Narrow to one request or the '
      + 'conversation a message was sent in. Each item has its recipient, words, the agent’s reason and '
      + 'evidence, and who answered it when. Email edits to From, To and Cc appear on the item. '
      + '`truncated` says the list holds more than one read returns.',
    inputSchema: {
      view: OutboxViewSchema.optional(),
      request: z.string().uuid().optional().describe('One request’s messages.'),
      conversationId: z.string().uuid().optional().describe('The message sent in this conversation.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const personDisplays = context.personDisplays
      if (!personDisplays) return CLIENTS_UNAVAILABLE
      return clientsCall(async () => {
        const scope = await newsletterScope(context.prisma, context.actorContext)
        if (!scope) return NOT_IN_CLIENTS
        const query = OutboxListQuerySchema.parse(input)
        const { rows, truncated } = await listOutboxItems(context.prisma, scope, query)
        return { items: await outboxItemViews({ personDisplays, prisma: context.prisma }, context.actorContext, scope,
          rows), truncated }
      })
    },
  },
  {
    name: 'nessie_clients_outbox_email_senders', title: 'List Outbox email senders', effect: 'read',
    description: 'List connected email mailboxes you can send from in the selected team. '
      + 'Pass a mailbox id to nessie_clients_outbox_email_update to change the From address.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const scope = await newsletterScope(context.prisma, context.actorContext)
      return scope ? { senders: await listOutboxEmailSenders(context.prisma, scope) } : NOT_IN_CLIENTS
    },
  },
  {
    name: 'nessie_clients_outbox_email_update', title: 'Edit Outbox email addressing', effect: 'write',
    description: 'Edit From, To or Cc on a prepared email in To review. This saves the draft without sending it. '
      + 'Read the new revision before sending or scheduling.',
    inputSchema: updateEmail.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { itemId, expectedRevision, endpointId, to, cc } = updateEmail.parse(input)
      return withEmail(context, itemId, async ({ item, personDisplays, scope }) => {
        const message = { ...item.message, ...(endpointId ? { senderEndpointId: endpointId } : {}),
          ...(to ? { to: to.join(', ') } : {}), ...(cc ? { cc: cc.join(', ') } : {}) }
        await context.prisma.$transaction((tx) => updateOutboxItemMessage(tx, scope, itemId,
          { expectedRevision, message }))
        return readOutboxItem({ personDisplays, prisma: context.prisma }, context.actorContext, scope, itemId)
      })
    },
  },
  {
    name: 'nessie_clients_outbox_email_send', title: 'Send or schedule an Outbox email', effect: 'write',
    openWorld: true,
    description: 'Send the reviewed Outbox email using its saved From, To and Cc. '
      + 'Set sendAt to schedule it instead. Confirm the saved addresses and get the current revision from '
      + 'nessie_clients_outbox_list first. Requires clients_send and permission to send from the selected mailbox.',
    inputSchema: sendEmail.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_send')
      const clients = context.clients
      if (!clients?.outbox) return CLIENTS_UNAVAILABLE
      const { itemId, expectedRevision, sendAt } = sendEmail.parse(input)
      return withEmail(context, itemId, async ({ item, personDisplays, scope }) => {
        const { actorContext, prisma } = context
        const deps = { ...clients.outbox, personDisplays, prisma, sms: null,
          authSecret: clients.send.threadTokenSecret, encryptionKeyRing: clients.send.encryptionSecret,
          fileService: clients.send.fileService }
        const reviewed = { expectedRevision, message: item.message }
        const result = sendAt
          ? await scheduleOutboxItemSend(deps, actorContext, scope, itemId, { ...reviewed, sendAt })
          : await sendOutboxItemNow(deps, actorContext, scope, itemId, reviewed)
        await emitAuditEvent(prisma, {
          action: sendAt ? 'comms.customer_message.scheduled' : 'comms.customer_message.sent', actorContext,
          metadata: { endpointId: result.endpointId, kind: 'email' }, outcome: 'success', resourceId: result.id,
          resourceType: 'outbox_item',
        })
        return result
      })
    },
  },
]
