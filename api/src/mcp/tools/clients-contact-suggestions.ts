import {
  CommsContactSuggestionListQuerySchema, CommsContactSuggestionListResponseSchema, CommsContactSuggestionSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { changeContactSuggestion, listContactSuggestions } from '../../services/comms/contacts/suggestion-actions.js'
import { clientsScope, NOT_IN_CLIENTS } from '../clients-runtime.js'
import type { McpToolDefinition } from '../tool-context.js'
import { contactPublisher, withContacts } from './clients-contact-access.js'

const List = CommsContactSuggestionListQuerySchema.omit({ teamId: true })
const suggestionId = z.string().uuid().describe('A suggestion id from nessie_clients_contact_suggestion_list.')

export const clientsContactSuggestionTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_contact_suggestion_list', title: 'List contact merge and link suggestions', effect: 'read',
    inputSchema: List.shape,
    description: 'List the selected team’s open or dismissed suggestions to merge contacts or link them to CRM records.',
    run: (context, input) => withContacts(context, 'clients_read', async contacts => {
      const actor = context.actorContext
      const scope = await clientsScope(context.prisma, actor)
      if (!scope?.teamIds.length) return NOT_IN_CLIENTS
      return CommsContactSuggestionListResponseSchema.parse(await listContactSuggestions(contacts, actor, scope,
        List.parse(input)))
    }),
  },
  ...(['dismiss', 'reopen'] as const).map((operation): McpToolDefinition => ({
    name: `nessie_clients_contact_suggestion_${operation}`,
    title: operation === 'dismiss' ? 'Dismiss a contact suggestion' : 'Reopen a contact suggestion',
    effect: 'write', inputSchema: { suggestionId },
    description: operation === 'dismiss' ? 'Dismiss an open merge or link suggestion.'
      : 'Return a dismissed merge or link suggestion to the open list.',
    run: (context, input) => withContacts(context, 'clients_write', async contacts =>
      CommsContactSuggestionSchema.parse(await changeContactSuggestion(contacts, context.actorContext,
        suggestionId.parse(input.suggestionId), operation === 'dismiss' ? 'dismissed' : 'open',
        contactPublisher(context)))),
  })),
]
