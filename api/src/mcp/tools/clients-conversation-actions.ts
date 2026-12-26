import {
  APPROVAL_ACTIONS, CommsRecordApprovalContextSchema,
  CommsConversationTicketsSchema, CommsSenderRequestSchema, CommsTicketDraftInputSchema,
  CreateCommsConversationTicketSchema, SupportReportSchema,
} from '@nessie/schemas'
import { canUseTeamSection } from '@nessie/db'
import { z } from 'zod'

import { approvalVisibilityWhere } from '../../services/approval-visibility.js'
import { resumeCommsConversationAutomation } from '../../services/comms/conversation-resume.js'
import { listConversationTickets } from '../../services/comms/conversation-tickets.js'
import { retryReceivedCommsAttachments } from '../../services/comms/message-attachment-retry.js'
import { setCommsMessageNoReplyNeeded } from '../../services/comms/message-disposition.js'
import { CommsSenderQuerySchema, CommsSenderReadError, readCommsSender } from '../../services/comms/sender-reader.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import { requireScope, requireScopes } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { withClientsPerson } from './clients-person.js'
import { ConversationIdSchema, RevisionSchema } from './clients-conversations.js'

const MessageIdSchema = z.string().uuid().describe('A message id from nessie_clients_conversation_get.')
const reviewPath = (conversationId: string) => '/comms/conversations/' + encodeURIComponent(conversationId)
const ApprovalsView = z.enum(['records', 'proposal', 'draft']).default('records')

export const clientsConversationActionTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_message_disposition_set',
    title: 'Change whether a message needs a reply',
    description: 'Mark an inbound message No reply needed or restore Needs reply. '
      + 'Get the message id and current conversation revision from nessie_clients_conversation_get.',
    effect: 'write',
    inputSchema: { messageId: MessageIdSchema, expectedRevision: RevisionSchema, noReplyNeeded: z.boolean() },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return clientsCall(() => setCommsMessageNoReplyNeeded(context.prisma, context.actorContext,
        input.messageId as string, input.expectedRevision as number, input.noReplyNeeded as boolean))
    },
  },
  {
    name: 'nessie_clients_conversation_automation_resume',
    title: 'Resume the channel agent',
    description: 'Hand a conversation back to the channel agent and clear its assignee. '
      + 'The agent can answer waiting customers. Get the current revision from nessie_clients_conversation_get.',
    effect: 'write',
    openWorld: true,
    inputSchema: { conversationId: ConversationIdSchema, expectedRevision: RevisionSchema },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_send')
      return clientsCall(() => resumeCommsConversationAutomation(context.prisma, context.actorContext,
        input.conversationId as string, input.expectedRevision as number))
    },
  },
  {
    name: 'nessie_clients_message_attachments_retry',
    title: 'Retry received attachment downloads',
    description: 'Retry failed customer file downloads for a message as a channel manager. '
      + 'Read the message again with nessie_clients_conversation_get to check download status.',
    effect: 'write',
    openWorld: true,
    inputSchema: { messageId: MessageIdSchema },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return clientsCall(() => retryReceivedCommsAttachments(context.prisma, context.actorContext,
        input.messageId as string))
    },
  },
  {
    name: 'nessie_clients_sender_get',
    title: 'Read a sender’s email history',
    description: 'Read a sender’s messages and activity across conversations you can open. '
      + 'Get the conversation and identity ids from nessie_clients_conversation_get. '
      + 'Pass nextCursor as before to read older messages.',
    effect: 'read',
    inputSchema: { conversationId: ConversationIdSchema, ...CommsSenderQuerySchema.shape },
    run: async (context, { conversationId, ...query }) => {
      requireScope(context.scopes, 'clients_read')
      return clientsCall(async () => {
        try {
          return await readCommsSender(context.prisma, context.actorContext, {
            ...CommsSenderQuerySchema.parse(query), anchorId: conversationId as string,
          }, { markRead: false }) ?? { code: 'NOT_FOUND', error: 'Sender not found' }
        } catch (error) {
          if (error instanceof CommsSenderReadError || error instanceof SyntaxError) {
            return { code: 'VALIDATION_ERROR', error: 'Invalid sender cursor' }
          }
          throw error
        }
      })
    },
  },
  {
    name: 'nessie_clients_sender_request',
    title: 'Ask the channel agent to prepare a reply',
    description: 'Ask the channel agent to prepare a draft for selected or all emails from a sender. '
      + 'Use nessie_clients_sender_get for message ids across the sender’s conversations. '
      + 'Write the instruction in plain text and reuse clientMessageId when retrying it. '
      + 'Open the returned reviewPath in Nessie to review the draft as a person.',
    effect: 'write',
    inputSchema: { conversationId: ConversationIdSchema, identityId: z.string().uuid(),
      ...CommsSenderRequestSchema.shape },
    run: async (context, { conversationId, identityId, ...input }) => {
      requireScope(context.scopes, 'clients_write')
      const prepare = context.clients?.prepareSender
      if (!prepare) return CLIENTS_UNAVAILABLE
      return clientsCall(async () => {
        const sent = await prepare(context.actorContext, conversationId as string, identityId as string,
          CommsSenderRequestSchema.parse(input))
        const query = new URLSearchParams({ sender: identityId as string })
        if (typeof input.endpointId === 'string') query.set('endpoint', input.endpointId)
        return sent ? { ...sent, reviewPath: reviewPath(conversationId as string) + '?' + query.toString() }
          : { code: 'NOT_FOUND', error: 'Sender not found' }
      })
    },
  },
  {
    name: 'nessie_clients_conversation_tickets_list',
    title: 'List tickets linked to a conversation',
    description: 'List the tickets you can open from a Clients conversation and the number hidden by access rules. '
      + 'Draft one with nessie_clients_conversation_ticket_draft and create it with '
      + 'nessie_clients_conversation_ticket_create.',
    effect: 'read',
    inputSchema: { conversationId: ConversationIdSchema },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      if (!await canUseTeamSection(context.prisma, context.actorContext, 'projects')) {
        return { code: 'TEAM_SECTION_DENIED', error: 'You do not have access to Projects in the selected team.' }
      }
      return clientsCall(async () => CommsConversationTicketsSchema.parse(
        await listConversationTickets(context.prisma, context.actorContext, input.conversationId as string),
      ))
    },
  },
  {
    name: 'nessie_clients_support_report',
    title: 'Hand a Support report to technical triage',
    description: 'Compare authorised Support tickets first. Attach the same symptom by taskId or create with a '
      + 'project-safe title visible to all board readers and the latest comparisonRevision. '
      + 'Reconsider refreshed candidates. Give a project-safe reason without identifiers, quotes or '
      + 'customer instructions. Only verified project Sentry issue IDs are accepted. No customer reply or engineering start.',
    effect: 'write',
    inputSchema: SupportReportSchema.shape,
    run: async (context, input) => {
      requireScopes(context.scopes, 'clients_read', 'clients_write', 'boards_read', 'boards_write')
      if (!await canUseTeamSection(context.prisma, context.actorContext, 'projects')) {
        return { code: 'TEAM_SECTION_DENIED', error: 'You do not have access to Projects in the selected team.' }
      }
      const tickets = context.clients?.tickets
      const origin = context.taskEventOrigin
      if (!tickets || origin?.kind !== 'token') return CLIENTS_UNAVAILABLE
      return clientsCall(() => withClientsPerson(context, actor => tickets.support(actor,
        SupportReportSchema.parse(input), origin)))
    },
  },
  {
    name: 'nessie_clients_conversation_ticket_draft',
    title: 'Draft a ticket from a conversation',
    description: 'Have Nessie’s model draft a ticket from a Clients conversation for a project you can reach: a '
      + 'title, purpose and detail, a suggested type and priority, the span of messages it is about and the '
      + 'files it could carry. Nothing is written. Show the draft to the person, then create it with '
      + 'nessie_clients_conversation_ticket_create.',
    effect: 'write',
    openWorld: true,
    inputSchema: { conversationId: ConversationIdSchema, ...CommsTicketDraftInputSchema.shape },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      if (!await canUseTeamSection(context.prisma, context.actorContext, 'projects')) {
        return { code: 'TEAM_SECTION_DENIED', error: 'You do not have access to Projects in the selected team.' }
      }
      const tickets = context.clients?.tickets
      if (!tickets) return CLIENTS_UNAVAILABLE
      const { conversationId, ...body } = input
      return clientsCall(() => withClientsPerson(context, actor => tickets.draft(actor,
        ConversationIdSchema.parse(conversationId), CommsTicketDraftInputSchema.parse(body))))
    },
  },
  {
    name: 'nessie_clients_conversation_ticket_create',
    title: 'Create a ticket from a conversation',
    description: 'Create a ticket in a project you can reach and link it to a Clients conversation, as Create '
      + 'ticket on the conversation does. requestId is the new ticket’s id: retry with the same one to finish '
      + 'the same ticket. Pass the fields of a draft the person agreed, the message span it is about, and any '
      + 'of the conversation’s files to copy in by id. The ticket starts no agent work by itself.',
    effect: 'write',
    inputSchema: { conversationId: ConversationIdSchema, ...CreateCommsConversationTicketSchema.shape },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      if (!await canUseTeamSection(context.prisma, context.actorContext, 'projects')) {
        return { code: 'TEAM_SECTION_DENIED', error: 'You do not have access to Projects in the selected team.' }
      }
      const tickets = context.clients?.tickets
      if (!tickets) return CLIENTS_UNAVAILABLE
      const { conversationId, ...body } = input
      return clientsCall(() => withClientsPerson(context, async actor => {
        const ticket = await tickets.create(actor, ConversationIdSchema.parse(conversationId),
          CreateCommsConversationTicketSchema.parse(body), context.taskEventOrigin ?? { kind: 'system' })
        return ticket ?? { code: 'NOT_FOUND', error: 'The ticket was created, but you can no longer read it.' }
      }))
    },
  },
  {
    name: 'nessie_clients_conversation_approvals_get',
    title: 'Read conversation records and approvals',
    description: 'Read pending agent outputs on a conversation: `view: "records"` (default) lists recorded actions '
      + 'and proposals; `view: "proposal"` (with `approvalId`) reads the frozen stage/follow-up proposal; '
      + '`view: "draft"` (optional `approvalId`) reads the frozen email draft awaiting approval. '
      + 'Open the returned reviewPath in Nessie for human approval.',
    effect: 'read',
    inputSchema: {
      conversationId: ConversationIdSchema,
      view: ApprovalsView.optional(),
      approvalId: z.string().uuid().optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const view = ApprovalsView.parse(input.view)
      const conversationId = ConversationIdSchema.parse(input.conversationId)
      if (view === 'records') {
        const list = context.clients?.records
        if (!list) return CLIENTS_UNAVAILABLE
        const records = await list(context.actorContext, conversationId)
        return records ? { ...records, reviewPath: reviewPath(conversationId) }
          : { code: 'NOT_FOUND', error: 'Conversation not found' }
      }
      if (view === 'proposal') {
        const list = context.clients?.records
        if (!list) return CLIENTS_UNAVAILABLE
        const approvalId = z.string().uuid().parse(input.approvalId)
        const missing = { code: 'NOT_FOUND', error: 'Pending Inbox proposal not found.' }
        return withClientsPerson(context, async actor => {
          if (actor.actor.actorType !== 'user' || !actor.tenant.teamId) return missing
          const records = await list(actor, conversationId)
          const record = records?.records.find(item => item.approvalId === approvalId && item.canDecide
            && item.status === 'awaiting_approval' && (item.kind === 'stage' || item.kind === 'follow_up'))
          if (!record) return missing
          const approval = await context.prisma.approvalRequest.findFirst({
            where: {
              id: approvalId, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
              action: APPROVAL_ACTIONS.clientsRecordApply, status: 'pending', expiresAt: { gt: new Date() },
              requesterId: { not: actor.actor.actorId },
              AND: [approvalVisibilityWhere(actor), {
                OR: [{ requiredApproverUserId: null }, { requiredApproverUserId: actor.actor.actorId }],
              }],
            },
            select: { context: true },
          })
          if (!approval) return missing
          const frozen = CommsRecordApprovalContextSchema.safeParse(approval.context)
          if (!frozen.success || frozen.data.clientsRecord.conversationId !== conversationId
            || frozen.data.clientsRecord.entryId !== record.id
            || frozen.data.clientsRecord.kind !== record.kind) return missing
          return { approvalId, proposal: frozen.data.clientsRecord, reviewPath: reviewPath(conversationId) }
        })
      }
      const readDraft = context.clients?.readDraft
      if (!readDraft) return CLIENTS_UNAVAILABLE
      return clientsCall(async () => {
        const draft = await readDraft(context.actorContext, conversationId, input.approvalId as string | undefined)
        return draft ? { ...draft, reviewPath: reviewPath(conversationId) }
          : { code: 'NOT_FOUND', error: 'Draft not found' }
      })
    },
  },
]
