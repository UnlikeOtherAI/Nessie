import {
  OutboxFollowupInputSchema, OutboxItemRevisionSchema, OutboxItemSendBackSchema, OutboxItemUpdateSchema,
} from '@nessie/schemas'
import { EMAIL_REVIEW_MEDIA_GUIDANCE } from '@nessie/runtime'
import { outboxRequestView, outboxSummary, restoreOutboxItem, skipOutboxItem, unscheduleOutboxItem,
  updateOutboxItemMessage, type OutboxScope } from '@nessie/team-admin'
import { z } from 'zod'

import { prepareHumanOutboxFollowup } from '../../services/comms/outbox-followup.js'
import { OutboxVersionNumberSchema, readOutboxVersion, readOutboxVersions } from '../../services/comms/outbox-history.js'
import { sendOutboxItemBack } from '../../services/comms/outbox-send-back.js'
import { readOutboxItem } from '../../services/comms/outbox.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope } from '../clients-runtime.js'
import { outboxPrivateSenders } from '../../services/comms/outbox-sender-access.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitClientsPerson } from './clients-person.js'

const ItemInput = z.object({ itemId: z.string().uuid().describe('The item ID from nessie_clients_outbox_list.') })
const RevisionInput = OutboxItemRevisionSchema.merge(ItemInput)
const UpdateInput = OutboxItemUpdateSchema.merge(ItemInput)
const SendBackInput = OutboxItemSendBackSchema.merge(ItemInput)
const VersionsInput = ItemInput.extend({ before: OutboxVersionNumberSchema.optional() })
const VersionInput = ItemInput.extend({ version: OutboxVersionNumberSchema })
const RequestInput = z.object({ requestId: z.string().uuid() })
const ConversationInput = z.object({ conversationId: z.string().uuid() })
const FollowupInput = OutboxFollowupInputSchema.merge(ConversationInput)

export const outboxMcpScope = async (context: McpToolContext) => {
  const scope = await newsletterScope(context.prisma, context.actorContext)
  return scope && { ...scope, privateSenders: await outboxPrivateSenders(context.prisma, context.actorContext, false) }
}

export const withOutboxScope = async <T>(context: McpToolContext,
  required: 'clients_read' | 'clients_write' | 'clients_send',
  run: (scope: OutboxScope) => Promise<T>,
) => {
  requireScope(context.scopes, required)
  return clientsCall(async () => {
    const scope = await outboxMcpScope(context)
    return scope ? run(scope) : NOT_IN_CLIENTS
  })
}

const stateChanges = [
  { name: 'nessie_clients_outbox_skip', title: 'Skip an Outbox item',
    description: 'Move a draft from To review to Skipped.', change: skipOutboxItem },
  { name: 'nessie_clients_outbox_restore', title: 'Restore an Outbox item',
    description: 'Return a skipped item or one waiting with the agent to To review.',
    change: restoreOutboxItem },
  { name: 'nessie_clients_outbox_unschedule', title: 'Unschedule an Outbox item',
    description: 'Cancel a scheduled send and return the item to To review.',
    change: unscheduleOutboxItem },
] as const

export const clientsOutboxReviewTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_outbox_item_get', title: 'Read an Outbox item', effect: 'read',
    description: 'Read one Outbox item’s body, addressing, status and revision. Find its ID with nessie_clients_outbox_list.',
    inputSchema: ItemInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_read', async (scope) => {
      const { personDisplays, prisma, actorContext } = context
      const { itemId } = ItemInput.parse(input)
      return personDisplays ? readOutboxItem({ personDisplays, prisma }, actorContext, scope, itemId)
        : CLIENTS_UNAVAILABLE
    }),
  },
  {
    name: 'nessie_clients_outbox_update', title: 'Edit an Outbox draft', effect: 'write',
    description: 'Save the body, subject, addressing or tracking on a draft in To review. Read the current revision with '
      + 'nessie_clients_outbox_item_get first and supply the body and the email subject when saving.'
      + EMAIL_REVIEW_MEDIA_GUIDANCE,
    inputSchema: UpdateInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_write', async (scope) => {
      const { personDisplays, prisma, actorContext } = context
      if (!personDisplays) return CLIENTS_UNAVAILABLE
      const { itemId, ...update } = UpdateInput.parse(input)
      await prisma.$transaction((tx) => updateOutboxItemMessage(tx, scope, itemId, update))
      return readOutboxItem({ personDisplays, prisma }, actorContext, scope, itemId)
    }),
  },
  {
    name: 'nessie_clients_outbox_send_back', title: 'Send an Outbox draft back to its agent', effect: 'write',
    description: 'Send a draft back to its preparing agent with a note using the revision from '
      + 'nessie_clients_outbox_item_get. Set everyWaiting to include the request’s other drafts you can change.',
    inputSchema: SendBackInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_write', async (scope) => {
      const { personDisplays, prisma, clients } = context
      if (!personDisplays || !clients?.outbox) return CLIENTS_UNAVAILABLE
      const { itemId, ...answer } = SendBackInput.parse(input)
      const admitted = await admitClientsPerson(context)
      if ('error' in admitted) return admitted
      return sendOutboxItemBack({ ...clients.outbox, personDisplays, prisma, sms: clients.send.sms,
        authSecret: clients.send.threadTokenSecret, encryptionKeyRing: clients.send.encryptionSecret,
        fileService: clients.send.fileService }, admitted.actor, scope, itemId, answer)
    }),
  },
  ...stateChanges.map(({ change, description, ...definition }): McpToolDefinition => ({
    ...definition, effect: 'write', inputSchema: RevisionInput.shape,
    description: description + ' Read the current revision with nessie_clients_outbox_item_get first.',
    run: (context, input) => withOutboxScope(context, 'clients_write', async (scope) => {
      const { personDisplays, prisma, actorContext } = context
      if (!personDisplays) return CLIENTS_UNAVAILABLE
      const { itemId, expectedRevision } = RevisionInput.parse(input)
      await prisma.$transaction((tx) => change(tx, scope, itemId, expectedRevision))
      return readOutboxItem({ personDisplays, prisma }, actorContext, scope, itemId)
    }),
  })),
  {
    name: 'nessie_clients_outbox_versions_list', title: 'List saved Outbox versions', effect: 'read',
    description: 'List the saved versions of an item from nessie_clients_outbox_list. '
      + 'Pass nextBefore back as before for the next page.',
    inputSchema: VersionsInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_read', async (scope) => {
      const { personDisplays, prisma, actorContext } = context
      const { itemId, before } = VersionsInput.parse(input)
      return personDisplays ? readOutboxVersions({ personDisplays, prisma }, actorContext, scope, itemId, before)
        : CLIENTS_UNAVAILABLE
    }),
  },
  {
    name: 'nessie_clients_outbox_version_get', title: 'Read a saved Outbox version', effect: 'read',
    description: 'Read a saved version’s subject, body and recipients. Use nessie_clients_outbox_versions_list for its number.',
    inputSchema: VersionInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_read', async (scope) => {
      const { personDisplays, prisma, actorContext } = context
      const { itemId, version } = VersionInput.parse(input)
      return personDisplays ? readOutboxVersion({ personDisplays, prisma }, actorContext, scope, itemId, version)
        : CLIENTS_UNAVAILABLE
    }),
  },
  {
    name: 'nessie_clients_outbox_summary', title: 'Read Outbox counts', effect: 'read',
    description: 'Count the selected team’s Outbox items by list and show requests that have messages waiting.',
    inputSchema: {},
    run: (context) => withOutboxScope(context, 'clients_read', (scope) => outboxSummary(context.prisma, scope)),
  },
  {
    name: 'nessie_clients_outbox_request_get', title: 'Read an Outbox request', effect: 'read',
    description: 'Read an Outbox request and its status. Find waiting request IDs with nessie_clients_outbox_summary.',
    inputSchema: RequestInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_read', (scope) =>
      outboxRequestView(context.prisma, scope, RequestInput.parse(input).requestId)),
  },
  {
    name: 'nessie_clients_outbox_followup_prepare', title: 'Prepare an Outbox follow-up', effect: 'write',
    description: 'Prepare an email or SMS reply for review in the Outbox. Get the current conversation and send revisions '
      + 'and the latest customer message ID from nessie_clients_conversation_get first.'
      + EMAIL_REVIEW_MEDIA_GUIDANCE,
    inputSchema: FollowupInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_write', async () => {
      const { conversationId, ...draft } = FollowupInput.parse(input)
      return prepareHumanOutboxFollowup(context.prisma, context.actorContext, conversationId, draft)
    }),
  },
]
