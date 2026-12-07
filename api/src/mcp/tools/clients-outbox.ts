import { ConnectedMailComposeInputSchema, OutboxListQuerySchema } from '@nessie/schemas'
import {
  listOutboxEmailSenders, loadOutboxItem, OutboxError, outboxTrackingDisabledBy,
  updateOutboxItemMessage, type OutboxScope,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../services/audit.js'
import { OutboxVersionNumberSchema, readOutboxVersion, readOutboxVersions } from '../../services/comms/outbox-history.js'
import {
  readOutboxItem, readOutboxItems, scheduleOutboxItemSend, sendOutboxItemNow,
} from '../../services/comms/outbox.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall } from '../clients-runtime.js'
import { withOutreach } from './clients-outreach-runtime.js'
import { admitClientsPerson } from './clients-person.js'
import { outboxMcpScope } from './clients-outbox-review.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/**
 * Clients › Outbox, for a program working as the person: one list of the
 * selected team's prepared messages, through the person's own list function
 * (`listOutboxItems`) and item view, so it holds what Clients › Outbox shows
 * them. Addressing, tracking and delivery use the same permissions and draft
 * revisions as the review screen.
 */
const emailItem = {
  itemId: z.string().uuid().describe('The draft id from nessie_clients_outbox_list.'),
  expectedRevision: z.number().int().nonnegative().describe('The revision you reviewed.'),
}
const updateEmail = z.object({
  ...emailItem,
  endpointId: z.string().uuid().optional().describe('A mailbox id from nessie_clients_outbox_email_senders_list.'),
  to: ConnectedMailComposeInputSchema.shape.to.optional().describe('Replace the To list. Omit to keep it.'),
  cc: ConnectedMailComposeInputSchema.shape.cc.describe('Replace Cc. Pass [] to clear it, or omit to keep it.'),
})
const sendEmail = z.object({
  ...emailItem,
  sendAt: z.string().datetime({ offset: true }).optional().describe('ISO timestamp to schedule. Omit to send now.'),
})

const withItem = async <T>(
  context: McpToolContext, itemId: string, channel: import('@nessie/schemas').OutboxChannel,
  run: (input: {
    scope: OutboxScope
    item: Awaited<ReturnType<typeof readOutboxItem>>
    personDisplays: NonNullable<McpToolContext['personDisplays']>
  }) => Promise<T>,
) => {
  const { actorContext, personDisplays, prisma } = context
  if (!personDisplays) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    const scope = await outboxMcpScope(context)
    if (!scope) return NOT_IN_CLIENTS
    const item = await readOutboxItem({ personDisplays, prisma }, actorContext, scope, itemId)
    if (item.channel !== channel) throw new OutboxError('OUTBOX_CHANNEL_UNSUPPORTED',
      channel === 'email' ? 'This draft is not an email' : 'This draft is not an SMS')
    return run({ item, personDisplays, scope })
  })
}

const sendReviewedOutboxItem = async (context: McpToolContext, input: Record<string, unknown>,
  channel: import('@nessie/schemas').OutboxChannel) => {
  requireScope(context.scopes, 'clients_send')
  const clients = context.clients
  if (!clients?.outbox) return CLIENTS_UNAVAILABLE
  const { outbox, send } = clients
  const { itemId, expectedRevision, sendAt } = sendEmail.parse(input)
  return withItem(context, itemId, channel, async ({ item, personDisplays, scope }) => {
    const admitted = await admitClientsPerson(context, channel === 'email' ? item.message.body : '')
    if ('error' in admitted) return admitted
    const { actor: actorContext } = admitted
    const { prisma } = context
    const deps = { ...outbox, personDisplays, prisma, sms: send.sms,
      authSecret: send.threadTokenSecret, encryptionKeyRing: send.encryptionSecret, fileService: send.fileService }
    const reviewed = { expectedRevision, message: item.message }
    const result = sendAt
      ? await scheduleOutboxItemSend(deps, actorContext, scope, itemId, { ...reviewed, sendAt })
      : await sendOutboxItemNow(deps, actorContext, scope, itemId, reviewed)
    await emitAuditEvent(prisma, {
      action: sendAt ? 'comms.customer_message.scheduled' : 'comms.customer_message.sent', actorContext,
      metadata: { endpointId: result.endpointId, kind: channel }, outcome: 'success', resourceId: result.id,
      resourceType: 'outbox_item',
    })
    return result
  })
}

export const clientsOutboxTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_outbox_tracking_get', title: 'Read Outbox tracking settings', effect: 'read',
    description: 'Read the selected team’s email open tracking switch and whether you may change it.',
    inputSchema: {},
    run: (context) => withOutreach(context, 'clients_read', async (clients, scope) =>
      clients.trackingSettings?.(scope.actorContext) ?? CLIENTS_UNAVAILABLE),
  },
  {
    name: 'nessie_clients_outbox_tracking_set', title: 'Change Outbox tracking settings', effect: 'delete',
    description: 'Set email open tracking for the selected team. Disabling deletes existing open records and '
      + 'retires issued pixels. Requires team administrator access.',
    inputSchema: { enabled: z.boolean() },
    run: (context, input) => withOutreach(context, 'clients_write', async (clients, scope) =>
      clients.trackingSettings?.(scope.actorContext, z.boolean().parse(input.enabled)) ?? CLIENTS_UNAVAILABLE),
  },
  {
    name: 'nessie_clients_outbox_message_tracking_set', title: 'Set tracking on a prepared email', effect: 'write',
    description: 'Change the open tracking choice on one email waiting for review. Requires its current revision. '
      + 'The team switch still controls whether a pixel can be sent.',
    inputSchema: { itemId: z.string().uuid(), expectedRevision: z.number().int().nonnegative(), enabled: z.boolean() },
    run: (context, input) => withOutreach(context, 'clients_write', async (_, scope) => {
      const itemId = z.string().uuid().parse(input.itemId)
      const expectedRevision = z.number().int().nonnegative().parse(input.expectedRevision)
      const trackOpens = z.boolean().parse(input.enabled)
      return context.prisma.$transaction(async (tx) => {
        const row = await loadOutboxItem(tx, scope, itemId)
        if (row.channel !== 'email') throw new OutboxError('OUTBOX_CHANNEL_UNSUPPORTED', 'Tracking is for email')
        await updateOutboxItemMessage(tx, scope, itemId, { expectedRevision,
          message: { body: row.body, subject: row.subject ?? '', trackOpens } })
        return { itemId, revision: expectedRevision + 1, trackOpens,
          enabled: trackOpens && !outboxTrackingDisabledBy(row.endpoint.team.outboxTrackingEnabled) }
      })
    }),
  },
  {
    name: 'nessie_clients_outbox_list', title: 'List Outbox messages', effect: 'read',
    description: 'List one Clients › Outbox list in the selected team: to_review (the default), scheduled, '
      + 'with_agent, sent or skipped. Sent is the waiting list. Use request or conversationId for historical sends, '
      + 'lifecycle for a stage, and nextCursor for the next page. Give itemId alone to open any authorised item. '
      + 'With itemId, history lists previous versions, beforeVersion pages them and version opens one saved body.',
    inputSchema: {
      ...OutboxListQuerySchema.omit({ unsent: true }).shape,
      itemId: z.string().uuid().optional(), history: z.boolean().optional(),
      beforeVersion: OutboxVersionNumberSchema.optional(),
      version: OutboxVersionNumberSchema.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const personDisplays = context.personDisplays
      if (!personDisplays) return CLIENTS_UNAVAILABLE
      return clientsCall(async () => {
        const scope = await outboxMcpScope(context)
        if (!scope) return NOT_IN_CLIENTS
        const { itemId, history, beforeVersion, version, ...filters } = input
        const deps = { personDisplays, prisma: context.prisma }
        const actor = context.actorContext
        if (itemId !== undefined) {
          if (Object.values(filters).some(value => value !== undefined) || (history && version !== undefined)
              || (beforeVersion !== undefined && !history)) return {
            code: 'VALIDATION_ERROR', error: 'Read either a list, one item, or its history',
          }
          const id = z.string().uuid().parse(itemId)
          if (history) return readOutboxVersions(deps, actor, scope, id,
            OutboxVersionNumberSchema.optional().parse(beforeVersion))
          if (version !== undefined) return readOutboxVersion(deps, actor, scope, id,
            OutboxVersionNumberSchema.parse(version))
          return readOutboxItem(deps, actor, scope, id)
        }
        if (history || beforeVersion !== undefined || version !== undefined) {
          return { code: 'VALIDATION_ERROR', error: 'History requires an itemId' }
        }
        const page = await readOutboxItems(deps, actor, scope, OutboxListQuerySchema.parse(filters))
        return page.error !== undefined ? { code: page.code, error: page.error } : page
      })
    },
  },
  {
    name: 'nessie_clients_outbox_email_senders_list', title: 'List Outbox email senders', effect: 'read',
    description: 'List From addresses for drafts in the selected team, including the paired person’s private senders. '
      + 'Pass a sender id to nessie_clients_outbox_email_update. The person sends from a private mailbox in the Outbox.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const scope = await outboxMcpScope(context)
      if (!scope) return NOT_IN_CLIENTS
      const senders = await listOutboxEmailSenders(context.prisma, scope)
      return { senders: senders.map(({ id, address, label, privateMailbox }) =>
        ({ id, address, label, privateMailbox })) }
    },
  },
  {
    name: 'nessie_clients_outbox_email_update', title: 'Edit Outbox email addressing', effect: 'write',
    description: 'Edit From, To or Cc on a prepared email in To review. This saves the draft without sending it. '
      + 'Read the new revision before sending or scheduling.',
    inputSchema: updateEmail.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { itemId, expectedRevision, endpointId, to, cc } = updateEmail.parse(input)
      return withItem(context, itemId, 'email', async ({ item, personDisplays, scope }) => {
        const message = { ...item.message, ...(endpointId ? { senderEndpointId: endpointId } : {}),
          ...(to ? { to: to.join(', ') } : {}), ...(cc ? { cc: cc.join(', ') } : {}) }
        await context.prisma.$transaction((tx) => updateOutboxItemMessage(tx, scope, itemId,
          { expectedRevision, message }))
        return readOutboxItem({ personDisplays, prisma: context.prisma }, context.actorContext, scope, itemId)
      })
    },
  },
  {
    name: 'nessie_clients_outbox_email_send', title: 'Send or schedule an Outbox email', effect: 'write',
    openWorld: true,
    description: 'Send the reviewed Outbox email using its saved From, To and Cc. '
      + 'Set sendAt to schedule it instead. Confirm the saved addresses and get the current revision from '
      + 'nessie_clients_outbox_item_get first. Linked documents must already be shared. '
      + 'A person can send an email with an unshared document from the Outbox.',
    inputSchema: sendEmail.shape,
    run: (context, input) => sendReviewedOutboxItem(context, input, 'email'),
  },
  {
    name: 'nessie_clients_outbox_sms_send', title: 'Send or schedule an Outbox text', effect: 'write',
    openWorld: true,
    description: 'Send the reviewed Outbox text to its saved number, or set sendAt to schedule it. '
      + 'Confirm the number and read the revision with nessie_clients_outbox_item_get first.',
    inputSchema: sendEmail.shape,
    run: (context, input) => sendReviewedOutboxItem(context, input, 'sms'),
  },
]
