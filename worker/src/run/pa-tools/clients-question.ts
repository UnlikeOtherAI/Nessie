import { AgentCardSpecSchema, CLIENTS_REPLY_PURPOSE, ClientsAskInputSchema, OrganizationIdSchema } from '@nessie/schemas'
import { assertCommsQuestionCurrentState, CommsQuestionError, decodeClientsReplyToken, ensureDefaultThread,
  lockCommsConversation, prepareCommsMailboxAgentAuthorityRead } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { postAgentCard } from './agent-card-post.js'
import { agentClientChannels, agentConversation, runConversationId, stampClientsRead } from './clients-conversations.js'

/** Customer input can reach only the configured, bound project-question destination. */
export const runClientsAskTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ClientsAskInputSchema.parse(input)
  const token = decodeClientsReplyToken(args.replyToken)
  const runContext = context.runContext
  if (!token || !runContext || context.actorContext.actionContext.purpose !== CLIENTS_REPLY_PURPOSE
    || token.c !== runConversationId(context)) throw new Error('Ask for help only on this customer’s Clients reply run.')
  const target = await agentConversation(context, await agentClientChannels(context), token.c)
  if (target.channel.provider !== 'email') throw new Error('Project questions currently require a Clients email account.')
  stampClientsRead(context, [target.channel])
  const mailboxAuthority = await prepareCommsMailboxAgentAuthorityRead(context.prisma, {
    endpointId: target.channel.endpointId, agentId: context.agentId, sending: true,
  }, context.uoaEntitlementDeps)
  const role = await context.prisma.$transaction(async tx => {
    const decision = await mailboxAuthority.authorize(tx)
    if (decision === 'unavailable') throw new CommsQuestionError('Mailbox authority is temporarily unavailable. Try again.', 503)
    return assertCommsQuestionCurrentState(tx, { endpointId: target.channel.endpointId,
      agentId: context.agentId }, decision)
  })
  const existing = await context.prisma.commsQuestion.findFirst({ where: {
    conversationId: token.c, inboundMessageId: token.m, agentId: context.agentId,
    questionRevision: role.questionRevision, conversationRevision: target.conversation.revision,
  }, select: { cardId: true, answeredAt: true } })
  if (existing) return { toolName: 'clients_ask', inputSummary: `conversationId=${token.c}`,
    outputPreview: JSON.stringify({ cardId: existing.cardId, state: existing.answeredAt ? 'answered' : 'waiting',
      instruction: existing.answeredAt ? 'Read the customer conversation again.' : 'Wait for the colleague’s explicit shared answer.' }),
    deliveredToConversation: true }
  const [channel, stream, inbound] = await Promise.all([
    context.prisma.channel.findUniqueOrThrow({ where: { id: role.questionChannelId! }, select: {
      id: true, organizationId: true, projectId: true, teamId: true, visibility: true, systemChannelType: true,
    } }),
    context.prisma.commsStream.findFirst({ where: { id: token.s, endpointId: target.channel.endpointId },
      select: { customerAddress: true, subject: true } }),
    context.prisma.commsMessage.findFirst({ where: { id: token.m, conversationId: token.c, streamId: token.s,
      kind: 'inbound', importedAt: null, repliedAt: null, noReplyNeededAt: null }, select: { body: true } }),
  ])
  if (!stream || !inbound) throw new Error('Read the current unanswered customer message before asking a colleague.')
  const destination = { ...channel, organizationId: OrganizationIdSchema.parse(channel.organizationId) }
  const threadId = await ensureDefaultThread(context.prisma, channel.id)
  const card = AgentCardSpecSchema.parse({ schemaVersion: 1, title: 'Answer for a customer',
    subtitle: 'Share only the answer you intend this customer to receive.', blocks: [
      { type: 'fields', items: [{ label: 'Customer', value: stream.customerAddress.slice(0, 300) },
        { label: 'Received by', value: target.channel.label.slice(0, 300) },
        { label: 'Subject', value: (stream.subject ?? '(no subject)').slice(0, 300) }] },
      { type: 'text', markdown: args.question },
      { type: 'details', summary: 'Customer’s message', blocks: [{ type: 'text',
        markdown: inbound.body.slice(0, 1900) + (inbound.body.length > 1900 ? '\n[Message excerpt]' : '') }] },
      { type: 'input', key: 'answer', label: 'Answer to share with this customer', input: 'textarea',
        required: true, maxLength: 4000 },
    ], actions: [{ key: 'share_answer', label: 'Share answer', style: 'primary', submits: true }] })
  const postingContext = { ...context, channel: destination, run: { ...context.run, threadId } }
  const postMailboxAuthority = await prepareCommsMailboxAgentAuthorityRead(context.prisma, {
    endpointId: target.channel.endpointId, agentId: context.agentId, sending: true,
  }, context.uoaEntitlementDeps)
  const posted = await postAgentCard(postingContext, runContext, {
    card, expiresAt: null, respondentUserIds: [],
    destination: { channel: destination, threadId },
    beforeCardCreated: async tx => {
      const decision = await postMailboxAuthority.consume(tx)
      if (decision === 'unavailable') throw new CommsQuestionError('Mailbox authority is temporarily unavailable. Try again.', 503)
      if (decision !== 'allowed') throw new CommsQuestionError('The customer responder is no longer authorized.')
    },
    afterCardCreated: async (tx, cardId) => {
      const locked = await lockCommsConversation(tx, token.c)
      if (locked?.endpointId !== role.endpointId) throw new Error('The customer conversation changed.')
      const currentMailbox = await postMailboxAuthority.recheck(tx)
      if (currentMailbox === 'unavailable') throw new CommsQuestionError('Mailbox authority is temporarily unavailable. Try again.', 503)
      await assertCommsQuestionCurrentState(tx, { endpointId: role.endpointId, agentId: context.agentId,
        channelId: channel.id, revision: role.questionRevision }, currentMailbox)
      const current = await tx.commsConversation.findFirst({ where: { id: token.c,
        revision: token.r, sendFenceRevision: token.f, assignedUserId: null, automationPausedAt: null },
      select: { id: true } })
      const latest = await tx.commsMessage.findFirst({ where: { conversationId: token.c, kind: 'inbound',
        importedAt: null, noReplyNeededAt: null }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { id: true } })
      if (!current || latest?.id !== token.m) throw new Error('The customer conversation changed; read it again.')
      await tx.agentCard.update({ where: { id: cardId }, data: { clientsQuestionCard: true } })
      await tx.commsQuestion.create({ data: { cardId, conversationId: token.c, inboundMessageId: token.m,
        streamId: token.s, customerAddress: stream.customerAddress,
        conversationRevision: token.r + 1, sendFenceRevision: token.f + 1,
        agentId: context.agentId, endpointId: role.endpointId, questionRevision: role.questionRevision } })
      await tx.commsConversation.update({ where: { id: token.c },
        data: { revision: { increment: 1 }, sendFenceRevision: { increment: 1 } } })
    },
  })
  return { toolName: 'clients_ask', inputSummary: `conversationId=${token.c}`, deliveredToConversation: true,
    outputPreview: JSON.stringify({ cardId: posted.cardId, channelId: channel.id, state: 'waiting',
      instruction: 'End this turn quietly. The colleague’s explicit shared answer will resume the customer reply. '
        + 'No email has been sent. Do not read project chatter or use handover to wait.' }) }
}
