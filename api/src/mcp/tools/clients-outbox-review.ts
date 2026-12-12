import {
  OutboxFollowupInputSchema, OutboxItemRevisionSchema, OutboxItemSendBackSchema, OutboxItemUpdateSchema,
} from '@nessie/schemas'
import { EMAIL_REVIEW_MEDIA_GUIDANCE } from '@nessie/runtime'
import {
  outboxRequestView, restoreOutboxItem, skipOutboxItem, unscheduleOutboxItem,
  updateOutboxItemMessage, type OutboxScope,
} from '@nessie/team-admin'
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
import { OutboxEmailAddressingSchema, updateOutboxAddressingOrTracking } from './clients-outbox.js'

const ItemIdSchema = z.string().uuid().describe('The item ID from nessie_clients_outbox_list.')
const ConversationInput = z.object({ conversationId: z.string().uuid() })
const FollowupInput = OutboxFollowupInputSchema.merge(ConversationInput)

const OutboxGetInput = z.object({
  itemId: ItemIdSchema.optional(),
  history: z.boolean().optional().describe('With itemId: list saved versions instead of reading the current draft.'),
  before: OutboxVersionNumberSchema.optional().describe('With itemId and history:true: nextBefore cursor.'),
  version: OutboxVersionNumberSchema.optional().describe('With itemId: read one saved version number.'),
  requestId: z.string().uuid().optional().describe('Read an Outbox request and its status instead of an item.'),
})

const OutboxUpdateInput = z.object({
  itemId: ItemIdSchema,
  expectedRevision: OutboxItemRevisionSchema.shape.expectedRevision,
  message: OutboxItemUpdateSchema.shape.message.optional(),
  ...OutboxEmailAddressingSchema.shape,
})

const OutboxTransitionAction = z.enum(['skip', 'restore', 'unschedule', 'send_back'])
const OutboxTransitionInput = z.object({
  action: OutboxTransitionAction,
  itemId: ItemIdSchema,
  expectedRevision: OutboxItemRevisionSchema.shape.expectedRevision,
  note: OutboxItemSendBackSchema.shape.note.optional(),
  everyWaiting: OutboxItemSendBackSchema.shape.everyWaiting.optional(),
})

export const outboxMcpScope = async (context: McpToolContext) => {
  const scope = await newsletterScope(context.prisma, context.actorContext)
  return scope && { ...scope, privateSenders: outboxPrivateSenders(context.actorContext, false) }
}

export const withOutboxScope = async <T>(
  context: McpToolContext,
  required: 'clients_read' | 'clients_write' | 'clients_send',
  run: (scope: OutboxScope) => Promise<T>,
) => {
  requireScope(context.scopes, required)
  return clientsCall(async () => {
    const scope = await outboxMcpScope(context)
    return scope ? run(scope) : NOT_IN_CLIENTS
  })
}

export const clientsOutboxReviewTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_outbox_get', title: 'Read an Outbox item, version or request', effect: 'read',
    description: 'Read one Outbox draft (`itemId`), its saved version list (`itemId` + `history: true`, optional `before`), '
      + 'a specific saved version (`itemId` + `version`), or an Outbox request (`requestId`).',
    inputSchema: OutboxGetInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_read', async (scope) => {
      const { itemId, history, before, version, requestId } = OutboxGetInput.parse(input)
      if (requestId !== undefined) {
        if (itemId !== undefined || history || before !== undefined || version !== undefined) {
          return { code: 'VALIDATION_ERROR', error: 'Provide either requestId or itemId.' }
        }
        return outboxRequestView(context.prisma, scope, requestId)
      }
      if (itemId === undefined) {
        return { code: 'VALIDATION_ERROR', error: 'Provide itemId or requestId.' }
      }
      if ((history && version !== undefined) || (before !== undefined && !history)) {
        return { code: 'VALIDATION_ERROR', error: 'Read either the item, its history list, or one version.' }
      }
      const { personDisplays, prisma, actorContext } = context
      if (!personDisplays) return CLIENTS_UNAVAILABLE
      const deps = { personDisplays, prisma }
      if (history) return readOutboxVersions(deps, actorContext, scope, itemId, before)
      if (version !== undefined) return readOutboxVersion(deps, actorContext, scope, itemId, version)
      return readOutboxItem(deps, actorContext, scope, itemId)
    }),
  },
  {
    name: 'nessie_clients_outbox_update', title: 'Edit an Outbox draft', effect: 'write',
    description: 'Edit a draft in To review: pass `message` to save body/subject/addressing/tracking, or pass '
      + '`endpointId`, `to`, `cc` and/or `trackOpens` to update email addressing or open tracking in place. '
      + 'Read `expectedRevision` with nessie_clients_outbox_get first.' + EMAIL_REVIEW_MEDIA_GUIDANCE,
    inputSchema: OutboxUpdateInput.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { itemId, expectedRevision, message, endpointId, to, cc, trackOpens } = OutboxUpdateInput.parse(input)
      if (message !== undefined) {
        return withOutboxScope(context, 'clients_write', async (scope) => {
          const { personDisplays, prisma, actorContext } = context
          if (!personDisplays) return CLIENTS_UNAVAILABLE
          await prisma.$transaction((tx) => updateOutboxItemMessage(tx, scope, itemId, { expectedRevision, message }))
          return readOutboxItem({ personDisplays, prisma }, actorContext, scope, itemId)
        })
      }
      if (endpointId === undefined && to === undefined && cc === undefined && trackOpens === undefined) {
        return { code: 'VALIDATION_ERROR', error: 'Provide message or one of endpointId, to, cc, trackOpens.' }
      }
      return updateOutboxAddressingOrTracking(context, { itemId, expectedRevision, endpointId, to, cc, trackOpens })
    },
  },
  {
    name: 'nessie_clients_outbox_transition', title: 'Change an Outbox draft’s queue state', effect: 'write',
    description: 'Move an Outbox draft (`action`: skip, restore, unschedule or send_back). '
      + 'skip moves To review → Skipped; restore returns Skipped/with_agent → To review; unschedule cancels a scheduled '
      + 'send; send_back returns the draft to its preparing agent with `note` (and optional `everyWaiting`). '
      + 'Read `expectedRevision` with nessie_clients_outbox_get first.',
    inputSchema: OutboxTransitionInput.shape,
    run: (context, input) => withOutboxScope(context, 'clients_write', async (scope) => {
      const { action, itemId, expectedRevision, note, everyWaiting } = OutboxTransitionInput.parse(input)
      const { personDisplays, prisma, actorContext, clients } = context
      if (!personDisplays) return CLIENTS_UNAVAILABLE
      if (action === 'send_back') {
        if (!clients?.outbox) return CLIENTS_UNAVAILABLE
        const answer = OutboxItemSendBackSchema.parse({ expectedRevision, note, everyWaiting: everyWaiting ?? false })
        const admitted = await admitClientsPerson(context)
        if ('error' in admitted) return admitted
        return sendOutboxItemBack({
          ...clients.outbox, personDisplays, prisma, sms: clients.send.sms,
          authSecret: clients.send.threadTokenSecret, encryptionKeyRing: clients.send.encryptionSecret,
          fileService: clients.send.fileService,
        }, admitted.actor, scope, itemId, answer)
      }
      const change = action === 'skip'
        ? skipOutboxItem
        : action === 'restore'
          ? restoreOutboxItem
          : unscheduleOutboxItem
      await prisma.$transaction((tx) => change(tx, scope, itemId, expectedRevision))
      return readOutboxItem({ personDisplays, prisma }, actorContext, scope, itemId)
    }),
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
