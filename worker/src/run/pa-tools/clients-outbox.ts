import { ClientsOutboxInputSchema, OutboxPreparedItemSchema, parseAgentId, parseChannelId,
  parseThreadId } from '@nessie/schemas'
import { ClientsOutboxError, prepareClientsOutbox, outboxChanged, validateOutboxMessage } from '@nessie/team-admin'
import { resolveLiveActingMember } from './access.js'
import { assertTeamWriteDestination } from './team-write-destination.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { buildRealtimeScopesForChannel } from './message-destination.js'

export const runClientsOutboxTool = async (context: BuiltinToolRuntimeContext, input: Record<string, unknown>) => {
  if (!context.run.interactive || context.actorContext.actionContext.purpose === 'clients.reply') {
    throw new Error('A person must request preparing or revising Outbox messages.')
  }
  const args = ClientsOutboxInputSchema.parse(input)
  const member = await resolveLiveActingMember(context)
  const { organizationId, teamId, userId } = member
  const grants = await context.prisma.commsEndpointGrant.findMany({ where: { userId,
    role: { in: ['responder', 'manager'] }, endpoint: { organizationId, teamId } }, select: { endpointId: true } })
  const endpointIds = grants.map(grant => grant.endpointId)
  if (args.action !== 'read') assertTeamWriteDestination(context, { organizationId, teamId },
    'Outbox messages are shared with the sending account’s reviewers. Restricted source content cannot be copied there.')
  if (args.action === 'prepare') {
    const result = await prepareClientsOutbox(context.prisma, { organizationId, teamId, userId }, {
      ...args, agentId: context.agentId, threadId: context.run.threadId,
        originKey: `outbox:${context.run.id}`, endpointIds,
    })
    try {
      await context.realtimeTransport.publishWs(buildRealtimeScopesForChannel({ organizationId,
        channelId: context.channel.id, systemChannelType: context.channel.systemChannelType ?? null }), {
        event: 'message.new', data: { agentId: parseAgentId(context.agentId),
          channelId: parseChannelId(context.channel.id),
          threadId: parseThreadId(context.run.threadId), messageId: result.cardMessageId, role: 'assistant',
          contentPreview: args.title },
      })
    } catch { console.error('[outbox] Could not announce request card', result.requestId) }
    return { outputPreview: JSON.stringify(result) }
  }
  const where = { request: { organizationId, teamId, agentId: context.agentId, threadId: context.run.threadId },
    OR: [{ request: { requesterUserId: userId } }, { endpointId: { in: endpointIds } }] }
  const admittedMessages = [context.run.messageId, ...(context.run.batchMessageIds ?? [])]
  if (args.action === 'read') {
    const rows = await context.prisma.clientsOutboxItem.findMany({ where: { AND: [where, {
      requestId: args.requestId, ...(args.cursor ? { id: { gt: args.cursor } } : {}),
    }] }, orderBy: { id: 'asc' }, take: 26 })
    const items = rows.slice(0, 25).map(row => ({ id: row.id, revision: row.revision, status: row.status,
      recipient: row.recipient, message: { ...(row.subject !== null ? { subject: row.subject } : {}), body: row.body },
      reason: row.reason, findings: row.findings, evidence: row.evidence, note: row.sentBackNote,
      canRewrite: row.status === 'with_agent' && Boolean(row.rewriteMessageId
        && admittedMessages.includes(row.rewriteMessageId)) }))
    context.consumedSources?.add({ scopeType: 'team', scopeId: teamId })
    return { outputPreview: JSON.stringify({ items, nextCursor: rows.length > 25 ? items.at(-1)!.id : null }) }
  }
  await context.prisma.$transaction(async tx => {
    for (const revision of args.items) {
      const item = await tx.clientsOutboxItem.findFirst({ where: { AND: [where, { id: revision.itemId }] } })
      if (!item) throw new ClientsOutboxError(404, 'NOT_FOUND', 'Message not found.')
      if (!item.rewriteMessageId || !admittedMessages.includes(item.rewriteMessageId)) {
        throw new Error('Only the person’s send-back run may rewrite this message. Read their note and use that wake.')
      }
      // The common validator checks linked finding IDs; the recipient and account are immutable.
      OutboxPreparedItemSchema.parse({ key: item.recipientKey, endpointId: item.endpointId,
        recipient: item.recipient, message: revision.message, reason: revision.reason, findings: revision.findings,
        evidence: revision.evidence })
      validateOutboxMessage(item.channel, (item.recipient as { address: string }).address, revision.message)
      const updated = await tx.clientsOutboxItem.updateMany({ where: { id: item.id,
        revision: revision.expectedRevision, status: 'with_agent', rewriteMessageId: item.rewriteMessageId }, data: {
        status: 'to_review', revision: { increment: 1 }, body: revision.message.body,
        subject: revision.message.subject ?? null, agentBody: revision.message.body,
        agentSubject: revision.message.subject ?? null, reason: revision.reason,
        findings: revision.findings, evidence: revision.evidence.map(entry => ({ ...entry,
          external: /^https?:\/\//u.test(entry.href) })), preparedAt: new Date(),
      } })
      if (!updated.count) throw outboxChanged()
    }
  }, { timeout: 30_000 })
  return { outputPreview: `${args.items.length} rewritten messages are back in To review. Nothing was sent.` }
}
