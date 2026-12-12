import {
  CommsConversationListQuerySchema,
  SalesStageSchema, CommsConversationSortSchema,
  CommsConversationStateFilterSchema,
  CommsConversationStateSchema,
  CommsConversationViewSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { eligibleCommsResponders, loadCommsConversationAccess } from '../../services/comms/access.js'
import {
  addCommsConversationNote,
  claimCommsConversation,
  updateCommsConversation,
} from '../../services/comms/conversation-changes.js'
import { loadCommsConversationDetail } from '../../services/comms/conversation-detail.js'
import { loadCommsConversationList } from '../../services/comms/conversation-list.js'
import { routeCommsRespondersByLanguage } from '../../services/comms/language-routing.js'
import { parseCommsMessageCursor } from '../../services/comms/message-page.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'

/**
 * Clients › Inbox, for a program working as the person: the conversations
 * their selected team's channels hold, what was said, and the changes the
 * inbox makes — a note, taking a conversation, its topic, state or assignee.
 *
 * Every call reads and changes through the inbox's own functions
 * (`loadCommsConversationList`, `loadCommsConversationAccess`, the
 * conversation change service), so it reaches the conversations the person
 * can and changes them by the inbox's rules. Reading here does not mark a
 * conversation read for the person, and never tells a customer anything:
 * no read receipt, no typing bubble.
 */

const CONVERSATION_NOT_FOUND = { code: 'NOT_FOUND', error: 'Conversation not found, or not one this account can reach.' }

export const ConversationIdSchema = z.string().uuid().describe('A conversation id from nessie_clients_conversation_list.')
export const RevisionSchema = z.number().int().positive()
  .describe('The conversation `revision` from nessie_clients_conversation_get; a change is refused if it moved on.')

export const clientsConversationTools = (): McpToolDefinition[] => [
  {
    description:
      'List customer conversations in the team’s Clients inbox — email, SMS, Facebook, Instagram and website '
      + 'chat. Filter by channel, assignee, CRM stage, state or search. A first message sent from the Outbox '
      + 'joins the list once the customer replies; `search` or `contactId` finds it before then. Use a '
      + 'conversation id with nessie_clients_conversation_get.',
    effect: 'read',
    inputSchema: {
      assignee: CommsConversationListQuerySchema.shape.assignee.describe('Only conversations assigned to this person.'),
      endpointId: CommsConversationListQuerySchema.shape.endpointId.describe('Only conversations on this channel.'),
      stage: CommsConversationListQuerySchema.shape.stage.describe('Only contacts at this CRM stage.'),
      teamId: CommsConversationListQuerySchema.shape.teamId.describe('A team id connected to this credential.'),
      contactId: z.string().uuid().optional().describe('Only conversations with this contact.'),
      cursor: z.string().min(1).max(500).optional().describe('`nextCursor` from the previous page.'),
      lifecycle: SalesStageSchema.shape.key.optional().describe('Open conversations at this operational sales stage.'),
      onlyUnreplied: z.boolean().optional().describe('Only conversations with a customer message waiting.'),
      search: z.string().trim().min(1).max(200).optional(),
      sort: CommsConversationSortSchema.optional(),
      state: CommsConversationStateFilterSchema.optional().describe('`open`: still asking something of the team.'),
      view: CommsConversationViewSchema.optional(),
    },
    title: 'List customer conversations',
    name: 'nessie_clients_conversation_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      if (!context.clients) return CLIENTS_UNAVAILABLE
      const result = await loadCommsConversationList({
        actor: context.actorContext,
        contacts: context.clients.contacts,
        prisma: context.prisma,
        query: CommsConversationListQuerySchema.parse({
          sort: input.sort,
          view: input.view,
          lifecycle: input.lifecycle,
          contact: input.contactId,
          cursor: input.cursor,
          onlyUnreplied: input.onlyUnreplied === true ? 'true' : undefined,
          search: input.search,
          state: input.state,
          endpointId: input.endpointId,
          // MCP has already resolved the optional teamId before dispatch.
          teamId: context.actorContext.tenant.teamId ?? undefined,
          assignee: input.assignee,
          stage: input.stage,
        }),
        requestId: context.actorContext.actionContext.requestId,
        stages: context.clients.stages,
      })
      if (result.state === 'invalid_cursor') return { code: 'INVALID_CURSOR', error: 'That cursor is not valid.' }
      if (result.state === 'not_found') return { code: 'NOT_IN_CLIENTS', error: 'This team has no Clients inbox for this account.' }
      if (result.state === 'crm_unavailable') return { code: 'CRM_UNAVAILABLE', error: 'The CRM could not be read.' }
      if (result.state === 'lifecycle_unavailable') return { code: 'LIFECYCLE_UNAVAILABLE', error: 'Sales stages are unavailable for this team.' }
      return {
        conversations: result.value.conversations.map((conversation) => ({
          assignedTo: conversation.assignedUserLabel,
          assignedUserId: conversation.assignedUserId,
          contactId: conversation.contactId,
          customer: conversation.customerLabel,
          id: conversation.id,
          lifecycle: conversation.lifecycle,
          automation: conversation.automation,
          latestDelivery: conversation.latestDelivery,
          latestMessage: conversation.latestMessage,
          latestMessageAt: conversation.latestMessageAt,
          provider: conversation.provider,
          state: conversation.state,
          topic: conversation.topic,
          unreadCount: conversation.unreadCount,
          waitingSince: conversation.oldestNeedsReplyAt,
        })),
        ...(result.value.nextCursor ? { nextCursor: result.value.nextCursor } : {}),
      }
    },
  },
  {
    description:
      'Read one customer conversation: its streams (the channel each is on), the messages and internal notes '
      + 'oldest first, what this account may do with it, and the revisions a change or a reply must name. To '
      + 'reply, use a stream id and that stream’s `latestCustomerMessageId`. `cursor` reads older messages.',
    effect: 'read',
    inputSchema: {
      conversationId: ConversationIdSchema,
      cursor: z.string().min(1).max(500).optional().describe('`olderMessagesCursor` from the previous read.'),
    },
    title: 'Read a customer conversation',
    name: 'nessie_clients_conversation_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      if (!context.clients) return CLIENTS_UNAVAILABLE
      const conversationId = input.conversationId as string
      const access = await loadCommsConversationAccess(context.prisma, context.actorContext, conversationId)
      if (!access) return CONVERSATION_NOT_FOUND
      const before = typeof input.cursor === 'string'
        ? parseCommsMessageCursor(input.cursor, conversationId) : undefined
      if (before === null) return { code: 'INVALID_CURSOR', error: 'That cursor is not valid.' }
      const [detail, latestInbound] = await Promise.all([
        loadCommsConversationDetail({
          prisma: context.prisma, actor: context.actorContext, access, contacts: context.clients.contacts,
          stages: context.clients.stages, requestId: context.actorContext.actionContext.requestId,
          before, humanAgentTag: false,
        }),
        Promise.all(access.conversation.streams.map(({ stream }) => context.prisma.commsMessage.findFirst({
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          select: { id: true },
          where: { conversationId, kind: 'inbound', streamId: stream.id },
        }))),
      ])
      const { conversation, messages, nextMessagesCursor, translation, clientLanguagePolicy } = detail
      return {
        conversation: {
          ...conversation,
          streams: conversation.streams.map((stream, index) => ({
            ...stream,
            customer: stream.customerDisplayName ?? stream.customerAddress,
            latestCustomerMessageId: latestInbound[index]?.id ?? null,
          })),
          waitingSince: conversation.oldestNeedsReplyAt,
        },
        messages: messages.map((message) => ({
          ...message,
          attachments: message.attachments.map((attachment) => attachment.name ?? attachment.kind),
          attachmentIds: message.attachments.flatMap((attachment) => attachment.id ? [attachment.id] : []),
          attachmentDetails: message.attachments.map(({ id, name, kind, contentType, sizeBytes, fetch }) => ({
            id, name, kind, contentType, sizeBytes, fetch,
          })),
          author: message.authorLabel,
        })),
        translation,
        clientLanguagePolicy,
        ...(nextMessagesCursor ? { olderMessagesCursor: nextMessagesCursor } : {}),
      }
    },
  },
  {
    description:
      'List the people this conversation can be assigned to: members who handle its channel and, where the '
      + 'customer needs a language, speak it. Use an id with nessie_clients_conversation_update.',
    effect: 'read',
    inputSchema: { conversationId: ConversationIdSchema },
    title: 'List possible assignees',
    name: 'nessie_clients_assignee_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const access = await loadCommsConversationAccess(
        context.prisma, context.actorContext, input.conversationId as string)
      if (!access) return CONVERSATION_NOT_FOUND
      const streams = access.conversation.streams
      const teamIds = [...new Set(streams.map(({ stream }) => stream.endpoint.teamId))]
      const users = await eligibleCommsResponders(context.prisma, context.actorContext, teamIds,
        streams.map(({ stream }) => stream.endpointId))
      const routed = teamIds.length === 1 ? await routeCommsRespondersByLanguage(context.prisma, {
        identityIds: streams.flatMap(({ stream }) => stream.identityId ? [stream.identityId] : []),
        teamId: teamIds[0]!,
        users,
      }) : []
      return { assignees: routed }
    },
  },
  {
    description:
      'Add an internal note to a conversation. Notes are for the team and are never sent to the customer.',
    effect: 'write',
    inputSchema: {
      body: z.string().trim().min(1).max(20_000),
      conversationId: ConversationIdSchema,
    },
    title: 'Add an internal note',
    name: 'nessie_clients_note_add',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return clientsCall(() => addCommsConversationNote(
        context.prisma, context.actorContext, input.conversationId as string, input.body as string,
      ))
    },
  },
  {
    description:
      'Take a conversation: assign it to this account and pause the channel’s agent on it, as Claim does in '
      + 'the inbox. Returns the new revision.',
    effect: 'write',
    inputSchema: { conversationId: ConversationIdSchema, expectedRevision: RevisionSchema },
    title: 'Take a conversation',
    name: 'nessie_clients_conversation_claim',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return clientsCall(() => claimCommsConversation(
        context.prisma, context.actorContext, input.conversationId as string, input.expectedRevision as number,
      ))
    },
  },
  {
    description:
      'Change a conversation’s topic, state (`needs_reply`, `waiting_on_customer`, `resolved`) or assignee '
      + '(an id from nessie_clients_assignee_list, or null to unassign; assigning needs manager access). '
      + 'Returns the new revision.',
    effect: 'write',
    inputSchema: {
      assignedUserId: z.string().uuid().nullable().optional(),
      conversationId: ConversationIdSchema,
      expectedRevision: RevisionSchema,
      state: CommsConversationStateSchema.optional(),
      topic: z.string().trim().min(1).max(300).optional(),
    },
    title: 'Update a conversation',
    name: 'nessie_clients_conversation_update',
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      if (input.topic === undefined && input.state === undefined && input.assignedUserId === undefined) {
        return { code: 'VALIDATION_ERROR', error: 'Name a topic, a state or an assignee to change.' }
      }
      return clientsCall(() => updateCommsConversation(context.prisma, context.actorContext,
        input.conversationId as string, {
          expectedRevision: input.expectedRevision as number,
          ...(input.assignedUserId !== undefined ? { assignedUserId: input.assignedUserId as string | null } : {}),
          ...(input.state !== undefined
            ? { state: input.state as z.infer<typeof CommsConversationStateSchema> } : {}),
          ...(input.topic !== undefined ? { topic: input.topic as string } : {}),
        }))
    },
  },
]
