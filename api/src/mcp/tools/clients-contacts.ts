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

const ListIdSchema = z.string().uuid().describe('A contact list id from nessie_clients_contactlists_list.')
const RecordIdsSchema = CommsContactListMembersInputSchema.shape.recordIds
  .describe('CRM record ids: the `recordId` of each person’s record key in nessie_clients_contact_list.')

const ContactListAction = z.enum(['create', 'rename', 'delete'])
const ContactListMembersAction = z.enum(['add', 'remove'])

export const clientsContactTools = (): McpToolDefinition[] => [
  ...clientsContactIdentityTools(),
  ...clientsContactMergeTools(),
  ...clientsContactSuggestionTools(),
  {
    description:
      'List the team’s customers: CRM people joined to channel contacts, most recently seen first. '
      + 'Set `countsOnly: true` to read only total contacts, unlinked contacts and open suggestion counts. '
      + '`q` searches by name, email or phone; `listId` reads one contact list, with the `forms` each person came through; `view: "unlinked"` lists unlinked contacts.',
    effect: 'read',
    inputSchema: {
      countsOnly: z.boolean().optional().describe('Return only contact, unlinked and open-suggestion counts.'),
      cursor: z.string().min(1).max(500).optional(),
      endpointId: CommsContactListQuerySchema.shape.endpointId,
      listId: z.string().uuid().optional(),
      q: z.string().trim().min(1).max(200).optional(),
      sort: z.enum(['lastSeen', 'name']).optional(),
      stage: CommsContactListQuerySchema.shape.stage,
      view: z.enum(['people', 'unlinked']).optional(),
    },
    title: 'List customers or counts',
    name: 'nessie_clients_contact_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (input.countsOnly === true) {
        if (!scope?.teamIds.length) return NOT_IN_CLIENTS
        return clientsCall(async () => CommsContactCountsSchema.parse(
          await countContacts(clients.contacts, context.actorContext, scope.teamIds)))
      }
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
          contacts: await searchContacts(clients.contacts, context.actorContext, scope, { q, teamId }),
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
    description: 'Create (`name`), rename (`listId`, `name`) or delete (`listId`, uses delete runner; people stay in CRM) '
      + 'a team contact list (`action`: create, rename or delete).',
    effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    inputSchema: {
      action: ContactListAction,
      listId: ListIdSchema.optional(),
      name: CommsContactListInputSchema.shape.name.optional(),
    },
    title: 'Create, rename or delete a contact list',
    name: 'nessie_clients_contactlist_write',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const action = ContactListAction.parse(input.action)
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      if (action === 'create') {
        return clientsCall(() => createContactList(clients.contacts, context.actorContext, scope,
          CommsContactListInputSchema.shape.name.parse(input.name)))
      }
      const id = ListIdSchema.parse(input.listId)
      if (action === 'rename') {
        return clientsCall(() => renameContactList(clients.contacts, context.actorContext, scope, id,
          CommsContactListInputSchema.shape.name.parse(input.name)))
      }
      return clientsCall(async () => {
        await deleteContactList(clients.contacts, context.actorContext, scope, id)
        return { deleted: true }
      })
    },
  },
  {
    description: 'Add (`action`: add) or remove (`action`: remove) people on a contact list by their CRM `recordIds`.',
    effect: 'write',
    inputSchema: {
      action: ContactListMembersAction,
      listId: ListIdSchema,
      recordIds: RecordIdsSchema,
    },
    title: 'Add or remove contact list members',
    name: 'nessie_clients_contactlist_members_set',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const action = ContactListMembersAction.parse(input.action)
      const clients = context.clients
      if (!clients) return CLIENTS_UNAVAILABLE
      const scope = await clientsScope(context.prisma, context.actorContext)
      if (!scope) return NOT_IN_CLIENTS
      const id = ListIdSchema.parse(input.listId)
      const recordIds = RecordIdsSchema.parse(input.recordIds)
      return clientsCall(() => action === 'add'
        ? addContactListRecords(clients.contacts, context.actorContext, scope, id, recordIds)
        : removeContactListRecords(clients.contacts, context.actorContext, scope, id, recordIds))
    },
  },
]
