import {
  OutreachBatchCreateSchema, OutreachBatchListQuerySchema, OutreachBatchReviewSchema,
  OutreachBatchSendSchema, OutreachBatchUpdateSchema, OutreachRecipientQuerySchema,
  OutreachSettingsUpdateSchema,
} from '@nessie/schemas'
import { listOutreachBatches, loadOutreachBatch, outreachBatchView, readOutreachSettings } from '@nessie/team-admin'
import { z } from 'zod'

import {
  cancelBatch, createBatch, listBatchRecipients, resumeBatch, reviewBatch, sendBatch, updateBatch,
} from '../../services/comms/outreach/batches.js'
import { updateSettings } from '../../services/comms/outreach/templates.js'
import type { McpToolDefinition } from '../tool-context.js'
import { withOutreach } from './clients-outreach-runtime.js'

const batchId = z.string().uuid().describe('A batch id returned by nessie_clients_outreach_list or create.')
const Id = z.object({ batchId }).strict()
const TransitionAction = z.enum(['review', 'cancel'])
const SendAction = z.enum(['send', 'resume']).default('send')

export const clientsOutreachTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_outreach_list', title: 'List outreach batches', effect: 'read',
    description: 'List outreach batches in the selected team, including batches for one conversation or CRM record.',
    inputSchema: OutreachBatchListQuerySchema.shape,
    run: (context, input) => withOutreach(context, 'clients_read', async (_, scope) =>
      listOutreachBatches(context.prisma, scope, OutreachBatchListQuerySchema.parse(input))),
  },
  {
    name: 'nessie_clients_outreach_get', title: 'Read an outreach batch', effect: 'read',
    description: 'Read a batch, its exact wording, fields, audience progress, renderings and delivery counts.',
    inputSchema: { batchId },
    run: (context, input) => withOutreach(context, 'clients_read', async (_, scope) =>
      outreachBatchView(await loadOutreachBatch(context.prisma, scope, Id.parse(input).batchId))),
  },
  {
    name: 'nessie_clients_outreach_create', title: 'Create an outreach draft', effect: 'write',
    description: 'Create a draft using a contact list, an SMS or email channel and a template or own wording. '
      + 'Nothing is sent. '
      + 'Discover channels with nessie_clients_channel_list and lists with nessie_clients_contactlists_list.',
    inputSchema: { batch: OutreachBatchCreateSchema },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) =>
      createBatch(clients.outreach, scope.actorContext, scope, OutreachBatchCreateSchema.parse(input.batch))),
  },
  {
    name: 'nessie_clients_outreach_update', title: 'Edit an outreach draft', effect: 'write',
    description: 'Change only the named draft fields at the revision last read. A change invalidates its old review.',
    inputSchema: { batchId, patch: OutreachBatchUpdateSchema },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) =>
      updateBatch(clients.outreach, scope.actorContext, scope,
        z.string().uuid().parse(input.batchId), OutreachBatchUpdateSchema.parse(input.patch))),
  },
  {
    name: 'nessie_clients_outreach_transition', title: 'Review or cancel an outreach batch', effect: 'write',
    description: 'Freeze/review an outreach batch (`action: "review"`, optional `restart`) to inspect audience, '
      + 'wording and cost, or cancel (`action: "cancel"`) an unsent or in-progress batch.',
    inputSchema: { action: TransitionAction, batchId, ...OutreachBatchReviewSchema.shape },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) => {
      const action = TransitionAction.parse(input.action)
      const id = z.string().uuid().parse(input.batchId)
      if (action === 'review') {
        return reviewBatch(clients.outreach, scope.actorContext, scope, id,
          OutreachBatchReviewSchema.parse({ restart: input.restart }))
      }
      return cancelBatch(clients.outreach, scope.actorContext, scope, id)
    }),
  },
  {
    name: 'nessie_clients_outreach_send', title: 'Send or resume an outreach batch', effect: 'write', openWorld: true,
    description: 'Send a reviewed outreach batch (`action: "send"`, default, with `expectedRevision`) or resume a '
      + 'paused batch (`action: "resume"`). Requires `clients_send` and channel send authority.',
    inputSchema: {
      action: SendAction.optional(),
      batchId,
      expectedRevision: OutreachBatchSendSchema.shape.expectedRevision.optional(),
    },
    run: (context, input) => withOutreach(context, 'clients_send', async (clients, scope) => {
      const action = SendAction.parse(input.action)
      const id = z.string().uuid().parse(input.batchId)
      if (action === 'resume') {
        return resumeBatch(clients.outreach, scope.actorContext, scope, id)
      }
      return sendBatch(clients.outreach, scope.actorContext, scope, id,
        OutreachBatchSendSchema.parse({ expectedRevision: input.expectedRevision }).expectedRevision)
    }),
  },
  {
    name: 'nessie_clients_outreach_recipients_list', title: 'List outreach recipients', effect: 'read',
    description: 'Read per-recipient delivery results, failure reasons and conversation links, a page at a time.',
    inputSchema: { batchId, query: OutreachRecipientQuerySchema.optional() },
    run: (context, input) => withOutreach(context, 'clients_read', async (_, scope) =>
      listBatchRecipients(context.prisma, scope, z.string().uuid().parse(input.batchId),
        OutreachRecipientQuerySchema.parse(input.query ?? {}))),
  },
  {
    name: 'nessie_clients_outreach_settings_get', title: 'Read outreach settings', effect: 'read',
    description: 'Read this team’s outreach opt-out wording and sending settings.', inputSchema: {},
    run: (context) => withOutreach(context, 'clients_read', async (_, scope) =>
      readOutreachSettings(context.prisma, scope)),
  },
  {
    name: 'nessie_clients_outreach_settings_update', title: 'Edit outreach settings', effect: 'write',
    description: 'Update the team’s outreach settings with the same manager authority as the settings screen.',
    inputSchema: { patch: OutreachSettingsUpdateSchema },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) =>
      updateSettings(clients.outreach, scope.actorContext, scope, OutreachSettingsUpdateSchema.parse(input.patch))),
  },
]
