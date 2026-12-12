import { CommsContactCountsSchema, CommsContactListInputSchema, CommsContactListMembersInputSchema,
  CommsContactListQuerySchema } from '@nessie/schemas'
import { z } from 'zod'

import { loadContactDetail } from '../../services/comms/contacts/detail.js'
import { countContacts, listContacts, searchContacts, validateContactListFilters } from '../../services/comms/contacts/list.js'
import {
  addContactListRecords,
  createContactList,
  deleteContactList,
  listContactLists,
  readContactList,
  removeContactListRecords,
  renameContactList,
} from '../../services/comms/contact-lists/service.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, clientsScope } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { clientsContactIdentityTools } from './clients-contact-identities.js'
import { clientsContactMergeTools } from './clients-contact-merges.js'
import { clientsContactSuggestionTools } from './clients-contact-suggestions.js'

/**
 * Clients › People and contact lists. People are read as the person reads
 * them — the CRM's records joined to the contacts the team's channels
 * reached, through `listContacts` / `loadContactDetail` under their own CRM
 * access. A contact list is the team's named set of CRM records; changing one
 * is the list service's, audited as every change is.
 */

const ListIdSchema = z.string().uuid().describe('A contact list id from nessie_clients_contactlists_list.')
const RecordIdsSchema = CommsContactListMembersInputSchema.shape.recordIds
  .describe('CRM record ids: the `recordId` of each person’s record key in nessie_clients_contact_list.')

export const clientsContactTools = (): McpToolDefinition[] => [
  ...clientsContactIdentityTools(),
  ...clientsContactMergeTools(),
  ...clientsContactSuggestionTools(),
  {
    description:
      'List the team’s customers: the CRM’s people joined to the contacts its channels reached, most recently '
      + 'seen first. `q` searches by name, email or phone (up to 10 matches); `listId` reads one contact list’s '
      + 'members on its own. Filter by channel `endpointId` or selected-team lifecycle `stage`. '
      + '`view: "unlinked"` lists contacts without a CRM record.',
    effect: 'read',
    inputSchema: {
      cursor: z.string().min(1).max(500).optional(),
      endpointId: CommsContactListQuerySchema.shape.endpointId,
      listId: z.string().uuid().optional(),
      q: z.string().trim().min(1).max(200).optional(),
      sort: z.enum(['lastSeen', 'name']).optional(),
      stage: CommsContactListQuerySchema.shape.stage,
      view: z.enum(['people', 'unlinked']).optional(),
    },
    title: 'List customers',
    name: 'nessie_clients_contact_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      const teamId = scope?.teamIds[0]
      if (!scope || !teamId) return NOT_IN_CLIENTS
      const filters = {
        teamId,
        view: input.view === 'unlinked' ? 'unlinked' as const : 'people' as const,
        stage: CommsContactListQuerySchema.shape.stage.parse(input.stage),
        endpointId: CommsContactListQuerySchema.shape.endpointId.parse(input.endpointId),
        listId: ListIdSchema.optional().parse(input.listId),
        q: typeof input.q === 'string' ? input.q : undefined,
      }
      const invalid = validateContactListFilters(filters)
      if (invalid) return { code: invalid.code, error: invalid.message }
      if (filters.endpointId && !scope.endpoints.some(endpoint => endpoint.id === filters.endpointId)) {
        return { code: 'NOT_FOUND', error: 'Endpoint not found' }
      }
      const { q } = filters
      if (q && !filters.listId && !filters.stage && !filters.endpointId && !input.cursor) {
        return clientsCall(async () => ({
          contacts: await searchContacts(clients.contacts, context.actorContext, scope,
            { q, teamId }),
        }))
      }
      return clientsCall(() => listContacts(clients.contacts, context.actorContext, scope, {
        ...filters,
        sort: (input.sort as 'lastSeen' | 'name' | undefined) ?? 'lastSeen',
        ...(typeof input.cursor === 'string' ? { cursor: input.cursor } : {}),
      }))
    },
  },
  {
    name: 'nessie_clients_contact_counts', title: 'Count contacts and open suggestions', effect: 'read',
    inputSchema: {},
    description: 'Read the total contacts, unlinked contacts and open suggestions in the selected team.',
    run: async context => {
      requireScope(context.scopes, 'clients_read')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope?.teamIds.length) return NOT_IN_CLIENTS
      return clientsCall(async () => CommsContactCountsSchema.parse(
        await countContacts(clients.contacts, context.actorContext, scope.teamIds)))
    },
  },
  {
    description:
      'Read one contact: their identities on each channel, their CRM record and the conversations they had.',
    effect: 'read',
    inputSchema: { contactId: z.string().uuid() },
    title: 'Read a customer',
    name: 'nessie_clients_contact_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      const detail = await clientsCall(() =>
        loadContactDetail(clients.contacts, context.actorContext, scope, input.contactId as string))
      return detail ?? { code: 'NOT_FOUND', error: 'Contact not found, or not one this account can reach.' }
    },
  },
  {
    description: 'List the team’s contact lists, with how many people each holds.',
    effect: 'read',
    inputSchema: {},
    title: 'List contact lists',
    name: 'nessie_clients_contactlists_list',
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      return { lists: scope ? await listContactLists(clients.contacts, context.actorContext, scope) : [] }
    },
  },
  {
    description: 'Read one contact list: its name, whether it needs consent, and how many people it holds. '
      + 'Its members are read with nessie_clients_contact_list and `listId`.',
    effect: 'read',
    inputSchema: { listId: ListIdSchema },
    title: 'Read a contact list',
    name: 'nessie_clients_contactlist_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => readContactList(clients.contacts, context.actorContext, scope,
        ListIdSchema.parse(input.listId)))
    },
  },
  {
    description: 'Create a contact list in the team. Names are unique in a team, ignoring letter case.',
    effect: 'write',
    inputSchema: { name: CommsContactListInputSchema.shape.name },
    title: 'Create a contact list',
    name: 'nessie_clients_contactlist_create',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => createContactList(clients.contacts, context.actorContext, scope, input.name as string))
    },
  },
  {
    description: 'Rename a contact list.',
    effect: 'write',
    inputSchema: { listId: ListIdSchema, name: CommsContactListInputSchema.shape.name },
    title: 'Rename a contact list',
    name: 'nessie_clients_contactlist_rename',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => renameContactList(clients.contacts, context.actorContext, scope,
        input.listId as string, input.name as string))
    },
  },
  {
    description: 'Delete a contact list. The people in it stay in the CRM, untouched.',
    effect: 'delete',
    inputSchema: { listId: ListIdSchema },
    title: 'Delete a contact list',
    name: 'nessie_clients_contactlist_delete',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(async () => {
        await deleteContactList(clients.contacts, context.actorContext, scope, input.listId as string)
        return { deleted: true }
      })
    },
  },
  {
    description:
      'Add people to a contact list by their CRM record ids. Records this account cannot read in the team’s '
      + 'CRM are left out; `changed` says how many were added.',
    effect: 'write',
    inputSchema: { listId: ListIdSchema, recordIds: RecordIdsSchema },
    title: 'Add people to a contact list',
    name: 'nessie_clients_contactlist_members_add',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => addContactListRecords(clients.contacts, context.actorContext, scope,
        input.listId as string, input.recordIds as string[]))
    },
  },
  {
    description: 'Take people out of a contact list by their CRM record ids.',
    effect: 'write',
    inputSchema: { listId: ListIdSchema, recordIds: RecordIdsSchema },
    title: 'Remove people from a contact list',
    name: 'nessie_clients_contactlist_members_remove',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      return clientsCall(() => removeContactListRecords(clients.contacts, context.actorContext, scope,
        input.listId as string, input.recordIds as string[]))
    },
  },
]
