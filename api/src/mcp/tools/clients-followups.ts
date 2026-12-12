import { ClientTaskChangeSchema, ClientTaskCreateSchema, ClientTaskQuerySchema,
  ClientTaskSearchSchema, CrmWatchWriteSchema, decodeCrmRevisionFields } from '@nessie/schemas'
import { z } from 'zod'

import type { McpToolDefinition } from '../tool-context.js'
import { withCrm } from './clients-crm-access.js'

const taskId = z.string().uuid().describe('A follow-up id from nessie_clients_task_list or create.')
const recordId = z.string().uuid().describe('The exact native CRM record id to watch.')

/** Existing Tasks and record-eye preferences, under the granting person's authority. */
export const clientsFollowupTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_task_search', title: 'Find a client for a follow-up', effect: 'read',
    description: 'Resolve a named client in the selected team before creating a follow-up. '
      + 'Use the returned CRM reference unchanged.', inputSchema: ClientTaskSearchSchema.shape,
    run: (context, input) => withCrm(context, 'clients_read', (crm) =>
      crm.tasks.search(context.actorContext, ClientTaskSearchSchema.parse(input))),
  },
  {
    name: 'nessie_clients_task_list', title: 'List client follow-ups', effect: 'read',
    description: 'Read permitted operational client Tasks in the selected team, with due dates, '
      + 'private reminder times and open/overdue/history filters.', inputSchema: ClientTaskQuerySchema.shape,
    run: (context, input) => withCrm(context, 'clients_read', (crm) =>
      crm.tasks.list(context.actorContext, ClientTaskQuerySchema.parse(input))),
  },
  {
    name: 'nessie_clients_task_get', title: 'Read a client follow-up', effect: 'read', inputSchema: { taskId },
    description: 'Read a permitted client Task, its current dates, client label and change history.',
    run: (context, input) => withCrm(context, 'clients_read', (crm) =>
      crm.tasks.read(context.actorContext, taskId.parse(input.taskId))),
  },
  {
    name: 'nessie_clients_task_people', title: 'List follow-up assignees', effect: 'read', inputSchema: {},
    description: 'Read current eligible people from the selected team’s authoritative directory.',
    run: context => withCrm(context, 'clients_read', async crm => ({
      people: (await crm.tasks.people(context.actorContext)).map(person => ({ id: person.id,
        displayName: person.displayName })),
    })),
  },
  {
    name: 'nessie_clients_task_create', title: 'Create a client follow-up', effect: 'write',
    inputSchema: { task: ClientTaskCreateSchema,
      requestId: z.string().uuid().describe('A stable caller-generated UUID, reused only for this exact task retry.') },
    description: 'Create an operational client Task, assigned to a current team person, with a due date and '
      + 'optional private in-app reminder. Customer data stays in CRM. This sends no customer message.',
    run: (context, input) => withCrm(context, 'clients_write', crm => crm.tasks.create(context.actorContext,
      ClientTaskCreateSchema.parse(input.task), z.string().uuid().parse(input.requestId),
      context.taskEventOrigin ?? { kind: 'system' })),
  },
  {
    name: 'nessie_clients_task_change', title: 'Change a client follow-up', effect: 'write',
    inputSchema: { taskId, change: ClientTaskChangeSchema },
    description: 'Reschedule, complete or cancel a permitted open follow-up. Read it first. Rescheduling preserves '
      + 'the reminder lead time unless remindAt is explicitly provided; history is retained.',
    run: (context, input) => withCrm(context, 'clients_write', crm => crm.tasks.change(context.actorContext,
      taskId.parse(input.taskId), ClientTaskChangeSchema.parse(input.change),
      context.taskEventOrigin ?? { kind: 'system' })),
  },
  {
    name: 'nessie_clients_crm_watch_targets_get', title: 'Read CRM watch notification targets', effect: 'read',
    inputSchema: { recordId }, description: 'List the existing agents this person may select for a record watch. '
      + 'A watch creates no new agent permission.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.watches.targets(context.actorContext, { ...scope, recordId: recordId.parse(input.recordId) })),
  },
  {
    name: 'nessie_clients_crm_watch_get', title: 'Read a personal CRM record watch', effect: 'read',
    inputSchema: { recordId }, description: 'Read the granting person’s own watch preference, revision and health. '
      + 'Preferences remain readable for pausing during a CRM outage.',
    run: (context, input) => withCrm(context, 'clients_read', (crm, scope) =>
      crm.watches.get(context.actorContext, { ...scope, recordId: recordId.parse(input.recordId) })),
  },
  {
    name: 'nessie_clients_crm_watch_save', title: 'Save a personal CRM record watch', effect: 'write',
    inputSchema: { recordId, watch: CrmWatchWriteSchema },
    description: 'Enable, update or pause the granting person’s own record watch at its expected revision. '
      + 'Enabling requires the live record schema/authority revisions and an existing allowed target. '
      + 'Criteria are model judged; the normal watch worker handles matching and recovery.',
    run: (context, input) => withCrm(context, 'clients_write', (crm, scope) => {
      const { objectId, ...watch } = decodeCrmRevisionFields(CrmWatchWriteSchema.parse(input.watch))
      return crm.watches.save(context.actorContext, { ...scope, objectId,
        recordId: recordId.parse(input.recordId) }, watch)
    }),
  },
]
