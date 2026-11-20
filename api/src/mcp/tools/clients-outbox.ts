import { OutboxListQuerySchema, OutboxViewSchema } from '@nessie/schemas'
import { listOutboxItems, loadOutboxItem, OutboxError, outboxTrackingDisabledBy,
  updateOutboxItemMessage } from '@nessie/team-admin'
import { z } from 'zod'

import { outboxItemViews } from '../../services/comms/outbox.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope } from '../clients-runtime.js'
import { withOutreach } from './clients-outreach-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/**
 * Clients › Outbox, for a program working as the person: one list of the
 * selected team's prepared messages, through the person's own list function
 * (`listOutboxItems`) and item view, so it holds what Clients › Outbox shows
 * them. The team switch and the prepared email preference use the same permissions as Clients. Every send
 * and schedule still goes through the Outbox.
 */
export const clientsOutboxTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_outbox_tracking_get', title: 'Read Outbox tracking settings', effect: 'read',
    description: 'Read the selected team’s email open tracking switch and whether you may change it.',
    inputSchema: {},
    run: (context) => withOutreach(context, 'clients_read', async (clients) =>
      clients.trackingSettings?.(context.actorContext) ?? CLIENTS_UNAVAILABLE),
  },
  {
    name: 'nessie_clients_outbox_tracking_set', title: 'Change Outbox tracking settings', effect: 'delete',
    description: 'Set email open tracking for the selected team. Disabling deletes existing open records and '
      + 'retires issued pixels. Requires team administrator access.',
    inputSchema: { enabled: z.boolean() },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients) =>
      clients.trackingSettings?.(context.actorContext, z.boolean().parse(input.enabled)) ?? CLIENTS_UNAVAILABLE),
  },
  {
    name: 'nessie_clients_outbox_message_tracking_set', title: 'Set tracking on a prepared email', effect: 'write',
    description: 'Change the open tracking choice on one email waiting for review. Requires its current revision. '
      + 'The team switch still controls whether a pixel can be sent.',
    inputSchema: { itemId: z.string().uuid(), expectedRevision: z.number().int().nonnegative(), enabled: z.boolean() },
    run: (context, input) => withOutreach(context, 'clients_write', async (_, scope) => {
      const itemId = z.string().uuid().parse(input.itemId)
      const expectedRevision = z.number().int().nonnegative().parse(input.expectedRevision)
      const trackOpens = z.boolean().parse(input.enabled)
      return context.prisma.$transaction(async (tx) => {
        const row = await loadOutboxItem(tx, scope, itemId)
        if (row.channel !== 'email') throw new OutboxError('OUTBOX_CHANNEL_UNSUPPORTED', 'Tracking is for email')
        await updateOutboxItemMessage(tx, scope, itemId, { expectedRevision,
          message: { body: row.body, subject: row.subject ?? '', trackOpens } })
        return { itemId, revision: expectedRevision + 1, trackOpens,
          enabled: trackOpens && !outboxTrackingDisabledBy(row.request.team.outboxTrackingEnabled) }
      })
    }),
  },
  {
    name: 'nessie_clients_outbox_list', title: 'List Outbox messages', effect: 'read',
    description: 'List one Clients › Outbox list in the selected team: to_review (the default), scheduled, '
      + 'with_agent (sent back to the agent with a note), sent or skipped. Narrow to one request or the '
      + 'conversation a message was sent in. Each item has its recipient, words, the agent’s reason and '
      + 'evidence, and who answered it when. `truncated` says the list holds more than one read returns.',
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
]
