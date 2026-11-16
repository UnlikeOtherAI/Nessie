import { CLIENTS_OUTREACH_READ_TOOL_ID, ClientsOutreachReadInputSchema } from '@nessie/schemas'

import type { BuiltinToolDefinition } from './builtin-tools-types.js'

export const CLIENTS_TASKS_READ_TOOL_ID = 'clients_tasks_read'

/*
 * What an agent reads of Clients without a person at the keyboard
 * (docs/standards/clients-crm-records.md → "Reads"). An agent on a Clients
 * channel reads what is on it, in attended and scheduled runs alike: each
 * tool here is `safe`, needs no live person and is withheld only when the run
 * may read nothing of Clients (`resolveAgentClientsAccess`). A customer's wake
 * and an untrusted event's wake never hold them.
 */

export const CLIENTS_READ_TOOL_DEFINITIONS: BuiltinToolDefinition[] = [
  {
    id: CLIENTS_TASKS_READ_TOOL_ID, category: 'clients', label: 'Read Client Next Steps',
    sharedAgentOnly: true, safe: true,
    summary: 'Search, list and read client next steps and the people they can be assigned to.',
    description: 'Read operational next steps in Clients → Tasks; these are Nessie Tasks, not CRM task records. '
      + 'Action list shows next steps by assignee and state; read returns one with its history; search resolves '
      + 'a named client to the reference a next step uses; people lists who can be assigned. In a scheduled '
      + 'run you read as the person who set the schedule. Read only: create and change next steps with '
      + 'clients_tasks.',
    parameters: { type: 'object', properties: {
      action: { type: 'string', enum: ['search', 'list', 'read', 'people'] },
      assignee: { type: 'string', description: 'List: me (default), all, or a current team person UUID.' },
      state: { type: 'string', enum: ['open', 'overdue', 'history'] },
      query: { type: 'string', description: 'Search: the client or company name.' },
      kind: { type: 'string', enum: ['business', 'person', 'location', 'record'] },
      provider: { type: 'string', enum: ['deepcrm', 'hubspot'] },
      objectId: { type: 'string', description: 'List: native CRM object ID.' },
      recordId: { type: 'string', description: 'List: exact resolved CRM record ID.' },
      cursor: { type: 'string', description: 'Opaque nextCursor from the previous page of the same search or list.' },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
      taskId: { type: 'string', description: 'Read: the next step.' },
    }, required: ['action'] },
  },
  {
    id: CLIENTS_OUTREACH_READ_TOOL_ID, category: 'clients', label: 'Read Outreach Batches',
    sharedAgentOnly: true, safe: true, deriveParametersFromInputSchema: true,
    parameters: { type: 'object', properties: { action: { type: 'string' } }, required: ['action'] },
    inputSchema: ClientsOutreachReadInputSchema,
    summary: 'Read outreach batches on your Clients channels and who they reached.',
    description: 'Read Clients → Outreach on the channels you were added to, and the batches you proposed. '
      + 'batch_list lists batches newest first (filter by status, conversationId or recordId); batch_get reads '
      + 'one with its words and counts; recipients_list shows who it went to and what happened to each '
      + '(filter by state or q); settings_get reads the team’s sending settings. Read only: nothing here '
      + 'prepares, approves or sends.',
  },
]
