import { ConnectedMailComposeInputSchema, OutboxListQuerySchema } from '@nessie/schemas'
import {
  listOutboxEmailSenders, loadOutboxItem, OutboxError, outboxSummary, outboxTrackingDisabledBy,
  updateOutboxItemMessage, type OutboxScope,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../services/audit.js'
import {
  readOutboxItem, readOutboxItems, scheduleOutboxItemSend, sendOutboxItemNow,
} from '../../services/comms/outbox.js'
import { outboxPrivateSenders } from '../../services/comms/outbox-sender-access.js'
import { CLIENTS_UNAVAILABLE, NOT_IN_CLIENTS, clientsCall, newsletterScope } from '../clients-runtime.js'
import { withOutreach } from './clients-outreach-runtime.js'
import { admitClientsPerson } from './clients-person.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const outboxMcpScope = async (context: McpToolContext) => {
  const scope = await newsletterScope(context.prisma, context.actorContext)
  return scope && { ...scope, privateSenders: outboxPrivateSenders(context.actorContext, false) }
}

export const withOutboxScope = async <T>(
  context: McpToolContext,
  required: 'clients_read' | 'clients_write',
  run: (scope: OutboxScope) => Promise<T>,
) => {
  requireScope(context.scopes, required)
  return clientsCall(async () => {
    const scope = await outboxMcpScope(context)
    return scope ? run(scope) : NOT_IN_CLIENTS
  })
}

const sendItemSchema = z.object({
  itemId: z.string().uuid().describe('The draft id from nessie_clients_outbox_list.'),
  expectedRevision: z.number().int().nonnegative().describe('The revision you reviewed.'),
  channel: z.enum(['email', 'sms']).optional().describe('Optional channel check; defaults to the draft’s own channel.'),
  sendAt: z.string().datetime({ offset: true }).optional().describe('ISO timestamp to schedule. Omit to send now.'),
})

const withOutboxItem = async <T>(
  context: McpToolContext,
  itemId: string,
  expectedChannel: import('@nessie/schemas').OutboxChannel | undefined,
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
    if (expectedChannel && item.channel !== expectedChannel) {
      throw new OutboxError(
        'OUTBOX_CHANNEL_UNSUPPORTED',
        expectedChannel === 'email' ? 'This draft is not an email' : 'This draft is not an SMS',
      )
    }
    return run({ item, personDisplays, scope })
  })
}

export const sendReviewedOutboxItem = async (
  context: McpToolContext,
  input: Record<string, unknown>,
  forcedChannel?: import('@nessie/schemas').OutboxChannel,
) => {
  requireScope(context.scopes, 'clients_send')
  const clients = context.clients
  if (!clients?.outbox) return CLIENTS_UNAVAILABLE
  const { outbox, send } = clients
  const { itemId, expectedRevision, channel, sendAt } = sendItemSchema.parse(input)
  const expectedChannel = forcedChannel ?? channel
  return withOutboxItem(context, itemId, expectedChannel, async ({ item, personDisplays, scope }) => {
    const itemChannel = item.channel
    const admitted = await admitClientsPerson(context, itemChannel === 'email' ? item.message.body : '')
    if ('error' in admitted) return admitted
    const { actor: actorContext } = admitted
    const { prisma } = context
    const deps = {
      ...outbox, personDisplays, prisma, sms: send.sms,
      authSecret: send.threadTokenSecret, encryptionKeyRing: send.encryptionSecret, fileService: send.fileService,
    }
    const reviewed = { expectedRevision, message: item.message }
    const result = sendAt
      ? await scheduleOutboxItemSend(deps, actorContext, scope, itemId, { ...reviewed, sendAt })
      : await sendOutboxItemNow(deps, actorContext, scope, itemId, reviewed)
    await emitAuditEvent(prisma, {
      action: sendAt ? 'comms.customer_message.scheduled' : 'comms.customer_message.sent', actorContext,
      metadata: { endpointId: result.endpointId, kind: itemChannel }, outcome: 'success', resourceId: result.id,
      resourceType: 'outbox_item',
    })
    return result
  })
}

export const updateOutboxAddressingOrTracking = async (
  context: McpToolContext,
  input: {
    itemId: string
    expectedRevision: number
    endpointId?: string
    to?: string[]
    cc?: string[]
    trackOpens?: boolean
  },
) => {
  if (input.trackOpens !== undefined
    && input.endpointId === undefined && input.to === undefined && input.cc === undefined) {
    return withOutreach(context, 'clients_write', async (_, scope) => {
      return context.prisma.$transaction(async (tx) => {
        const row = await loadOutboxItem(tx, scope, input.itemId)
        if (row.channel !== 'email') throw new OutboxError('OUTBOX_CHANNEL_UNSUPPORTED', 'Tracking is for email')
        await updateOutboxItemMessage(tx, scope, input.itemId, {
          expectedRevision: input.expectedRevision,
          message: { body: row.body, subject: row.subject ?? '', trackOpens: input.trackOpens },
        })
        return {
          itemId: input.itemId,
          revision: input.expectedRevision + 1,
          trackOpens: input.trackOpens,
          enabled: Boolean(input.trackOpens) && !outboxTrackingDisabledBy(row.endpoint.team.outboxTrackingEnabled),
        }
      })
    })
  }
  requireScope(context.scopes, 'clients_write')
  return withOutboxItem(context, input.itemId, 'email', async ({ item, personDisplays, scope }) => {
    const message = {
      ...item.message,
      ...(input.endpointId ? { senderEndpointId: input.endpointId } : {}),
      ...(input.to ? { to: input.to.join(', ') } : {}),
      ...(input.cc ? { cc: input.cc.join(', ') } : {}),
      ...(input.trackOpens !== undefined ? { trackOpens: input.trackOpens } : {}),
    }
    await context.prisma.$transaction((tx) => updateOutboxItemMessage(tx, scope, input.itemId, {
      expectedRevision: input.expectedRevision,
      message,
    }))
    return readOutboxItem({ personDisplays, prisma: context.prisma }, context.actorContext, scope, input.itemId)
  })
}

export const OutboxEmailAddressingSchema = z.object({
  endpointId: z.string().uuid().optional().describe('A mailbox id from nessie_clients_outbox_email_senders_list.'),
  to: ConnectedMailComposeInputSchema.shape.to.optional().describe('Replace the To list. Omit to keep it.'),
  cc: ConnectedMailComposeInputSchema.shape.cc.describe('Replace Cc. Pass [] to clear it, or omit to keep it.'),
  trackOpens: z.boolean().optional().describe('Toggle open tracking on an email draft in To review.'),
})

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
    name: 'nessie_clients_outbox_list', title: 'List Outbox messages or counts', effect: 'read',
    description: 'List one Clients › Outbox queue in the selected team: to_review (the default), scheduled, '
      + 'with_agent, sent or skipped. Set `summary`: true to read queue counts and waiting request ids instead. '
      + 'Use nessie_clients_outbox_get to read one item, its versions or a waiting request.',
    inputSchema: {
      ...OutboxListQuerySchema.omit({ unsent: true }).shape,
      summary: z.boolean().optional().describe('Return counts by queue and waiting request ids instead of listing items.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { summary, ...filters } = input
      if (summary === true) {
        return clientsCall(async () => {
          const scope = await outboxMcpScope(context)
          return scope ? outboxSummary(context.prisma, scope) : NOT_IN_CLIENTS
        })
      }
      const personDisplays = context.personDisplays
      if (!personDisplays) return CLIENTS_UNAVAILABLE
      return clientsCall(async () => {
        const scope = await outboxMcpScope(context)
        if (!scope) return NOT_IN_CLIENTS
        const page = await readOutboxItems({ personDisplays, prisma: context.prisma }, context.actorContext, scope,
          OutboxListQuerySchema.parse(filters))
        return page.error !== undefined ? { code: page.code, error: page.error } : page
      })
    },
  },
  {
    name: 'nessie_clients_outbox_email_senders_list', title: 'List Outbox email senders', effect: 'read',
    description: 'List From addresses for drafts in the selected team, including the paired person’s private senders. '
      + 'Pass a sender id as `endpointId` to nessie_clients_outbox_update. The person sends from a private mailbox in the Outbox.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      const scope = await outboxMcpScope(context)
      if (!scope) return NOT_IN_CLIENTS
      const senders = await listOutboxEmailSenders(context.prisma, scope)
      return {
        senders: senders.map(({ id, address, label, privateMailbox }) => ({ id, address, label, privateMailbox })),
      }
    },
  },
  {
    name: 'nessie_clients_outbox_send', title: 'Send or schedule an Outbox draft', effect: 'write',
    openWorld: true,
    description: 'Send a reviewed Outbox email or SMS draft using its saved addressing, or pass `sendAt` to schedule '
      + 'it. Read the draft and current revision with nessie_clients_outbox_get first. Linked documents on email must '
      + 'already be shared.',
    inputSchema: sendItemSchema.shape,
    run: (context, input) => sendReviewedOutboxItem(context, input),
  },
]
