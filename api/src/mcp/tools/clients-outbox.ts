import { OutboxListQuerySchema, OutboxViewSchema } from '@nessie/schemas'
import { listOutboxItems } from '@nessie/team-admin'
import { z } from 'zod'

import { outboxItemViews } from '../../services/comms/outbox.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/**
 * Clients › Outbox, for a program working as the person: one list of the
 * selected team's prepared messages, through the person's own list function
 * (`listOutboxItems`) and item view, so it holds what Clients › Outbox shows
 * them. Every team member reads it; sending, scheduling and every other
 * answer stay in Clients.
 */
export const clientsOutboxTools = (): McpToolDefinition[] => [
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
