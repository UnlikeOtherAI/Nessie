import {
  OutreachBatchCreateSchema, OutreachBatchListQuerySchema, OutreachBatchReviewSchema,
  OutreachBatchSendSchema, OutreachBatchUpdateSchema, OutreachRecipientQuerySchema,
  OutreachSettingsUpdateSchema,
} from '@nessie/schemas'
import { listOutreachBatches, loadOutreachBatch, outreachBatchView, readOutreachSettings } from '@nessie/team-admin'
import { z } from 'zod'

import { cancelBatch, createBatch, listBatchRecipients, resumeBatch, reviewBatch,
  sendBatch, updateBatch } from '../../services/comms/outreach/batches.js'
import { updateSettings } from '../../services/comms/outreach/templates.js'
import type { McpToolDefinition } from '../tool-context.js'
import { withOutreach } from './clients-outreach-runtime.js'

const batchId = z.string().uuid().describe('A batch id returned by nessie_clients_outreach_list or create.')
const Id = z.object({ batchId }).strict()

/** The batch screen's workflows, without a browser-only path to any capability. */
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
    description: 'Create a draft using a contact list, channel and template or own wording. Nothing is sent. '
      + 'Discover channels with nessie_clients_channel_list and lists with nessie_clients_contactlists_list.',
    inputSchema: { batch: OutreachBatchCreateSchema },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) =>
      createBatch(clients.outreach, context.actorContext, scope, OutreachBatchCreateSchema.parse(input.batch))),
  },
  {
    name: 'nessie_clients_outreach_update', title: 'Edit an outreach draft', effect: 'write',
    description: 'Change only the named draft fields at the revision last read. A change invalidates its old review.',
    inputSchema: { batchId, patch: OutreachBatchUpdateSchema },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) =>
      updateBatch(clients.outreach, context.actorContext, scope,
        z.string().uuid().parse(input.batchId), OutreachBatchUpdateSchema.parse(input.patch))),
  },
  {
    name: 'nessie_clients_outreach_review', title: 'Review an outreach batch', effect: 'write',
    description: 'Read and freeze the audience, personalize wording and estimate cost. Repeat while preview is null; '
      + 'restart only to reread a changed audience. Inspect wording and skip reasons before Send.',
    inputSchema: { batchId, ...OutreachBatchReviewSchema.shape },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) =>
      reviewBatch(clients.outreach, context.actorContext, scope, z.string().uuid().parse(input.batchId),
        OutreachBatchReviewSchema.parse({ restart: input.restart }))),
  },
  {
    name: 'nessie_clients_outreach_send', title: 'Send a reviewed outreach batch', effect: 'write', openWorld: true,
    description: 'Send or schedule only the exact batch revision returned by your completed Review. Requires '
      + 'the separately granted clients_send permission and current channel responder/manager authority.',
    inputSchema: { batchId, ...OutreachBatchSendSchema.shape },
    run: (context, input) => withOutreach(context, 'clients_send', async (clients, scope) =>
      sendBatch(clients.outreach, context.actorContext, scope, z.string().uuid().parse(input.batchId),
        OutreachBatchSendSchema.parse({ expectedRevision: input.expectedRevision }).expectedRevision)),
  },
  {
    name: 'nessie_clients_outreach_cancel', title: 'Cancel an outreach batch', effect: 'write',
    description: 'Cancel an unsent batch or stop the remaining recipients of a sending batch. Delivered messages stay.',
    inputSchema: { batchId },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) =>
      cancelBatch(clients.outreach, context.actorContext, scope, Id.parse(input).batchId)),
  },
  {
    name: 'nessie_clients_outreach_resume', title: 'Resume paused outreach', effect: 'write', openWorld: true,
    description: 'Resume a paused batch as the current caller, rechecking send authority. Unknown outcomes are not resent.',
    inputSchema: { batchId },
    run: (context, input) => withOutreach(context, 'clients_send', async (clients, scope) =>
      resumeBatch(clients.outreach, context.actorContext, scope, Id.parse(input).batchId)),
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
      updateSettings(clients.outreach, context.actorContext, scope, OutreachSettingsUpdateSchema.parse(input.patch))),
  },
]
