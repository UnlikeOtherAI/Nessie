import { claimThreadRunOrPend, enqueueRunExecution } from '@nessie/db'
import { withActionContext, withDelegatedSystemDmIdentity, parseAgentId, parseChannelId, parseThreadId,
  parseRunId, parseTaskId, type AuthorizedActionContext } from '@nessie/schemas'
import { ClientsOutboxError, outboxChanged } from '@nessie/team-admin'
import { findThreadForUser } from '../message-read-state.js'
import { canAdminPostInChannel, prepareChannelMessageInsert } from '../channel-posting-policy.js'
import { loadOutboxItem, outboxAccessWhere, type OutboxDeps } from './outbox-read.js'
import { outboxRewriteCanRetry } from './outbox-rewrite-state.js'

/** A request's rewrite remains in its original conversation, with the presser's own authority. */
export const sendBackOutboxItem = async (deps: OutboxDeps, actor: AuthorizedActionContext, id: string,
  input: { expectedRevision: number; note: string; everyWaiting: boolean }, retry = false) => {
  const { prisma } = deps
  const item = await loadOutboxItem(deps, actor, id)
  const thread = await findThreadForUser(prisma, item.request.threadId, actor.actor.actorId,
    actor.tenant.organizationId, item.request.teamId, actor.actionContext.uoaIdentity,
    actor.actionContext.uoaTeamRoles, actor)
  if (!thread) {
    throw new ClientsOutboxError(403, 'OUTBOX_REWRITE_PRIVATE',
      'Only a participant in the original conversation can send a note to the agent.')
  }
  const agent = await prisma.agent.findFirst({ where: { id: item.request.agentId, deletedAt: null },
    select: { id: true } })
  const bound = thread.agentId === item.request.agentId || Boolean(await prisma.agentBinding.findFirst({
    where: { channelId: thread.channelId, agentId: item.request.agentId }, select: { id: true },
  }))
  if (!agent || !bound) throw new ClientsOutboxError(409, 'OUTBOX_AGENT_UNAVAILABLE',
    'The preparing agent is no longer in this conversation.')
  const where = await outboxAccessWhere(deps, actor)
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: thread.channelId },
    include: { organization: { select: { externalOrgId: true } }, team: { select: { externalTeamId: true } } } })
  const isVerifiedAdmin = await canAdminPostInChannel(prisma, channel, actor.actor.actorId, actor)
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM clients_outbox_requests WHERE id = ${item.requestId}::uuid FOR UPDATE`
    const current = await tx.clientsOutboxItem.findUniqueOrThrow({ where: { id } })
    if (current.status === 'with_agent' && current.revision === input.expectedRevision + 1
      && current.sentBackNote === input.note && current.sentBackByUserId === actor.actor.actorId) return
    if (retry && !await outboxRewriteCanRetry(tx, item.request)) throw outboxChanged()
    const from = retry ? 'with_agent' : 'to_review'
    if (current.revision !== input.expectedRevision || current.status !== from
      || (current.deliveryState && current.deliveryState !== 'failed')) throw outboxChanged()
    const targets = await tx.clientsOutboxItem.findMany({ where: { AND: [where, { requestId: item.requestId,
      status: from, ...(!input.everyWaiting ? { id } : {}),
      ...(retry ? { rewriteMessageId: item.rewriteMessageId } : {}),
      OR: [{ deliveryState: null }, { deliveryState: 'failed' }] }] }, select: { id: true, revision: true } })
    if (!targets.some(target => target.id === current.id)) throw outboxChanged()
    const actorContext = withActionContext(withDelegatedSystemDmIdentity(actor,
      { systemChannelType: thread.channel.systemChannelType }), {
      agentId: parseAgentId(agent.id), channelId: parseChannelId(thread.channelId),
      threadId: parseThreadId(thread.id), purpose: 'clients.outbox.rewrite',
    })
    await prepareChannelMessageInsert(tx, { channelId: channel.id, isVerifiedAdmin,
      isHumanComposerSend: true, userId: actor.actor.actorId })
    const message = await tx.message.create({ data: { role: 'user', userId: actor.actor.actorId, threadId: thread.id,
      content: input.note, metadata: { clientsOutboxRewrite: { requestId: item.requestId, count: targets.length } } } })
    const changed = await tx.clientsOutboxItem.updateMany({ where: { status: from,
      AND: [where, { OR: [{ deliveryState: null }, { deliveryState: 'failed' }] }],
      OR: targets.map(target => ({ id: target.id, revision: target.revision })) },
      data: { status: 'with_agent', revision: { increment: 1 }, sentBackAt: new Date(),
        sentBackByUserId: actor.actor.actorId, sentBackNote: input.note, rewriteMessageId: message.id,
        deliveryState: null, deliveryCode: null } })
    if (changed.count !== targets.length) throw outboxChanged()
    const promptOverride = `The person returned ${targets.length} Outbox messages for request ${item.requestId}. `
      + 'Read them with clients_outbox action read; follow nextCursor until null. '
      + 'The records contain the current words and note. Rewrite only items with canRewrite true, '
      + 'using action rewrite with items batches of up to 100 and their current revisions. '
      + 'Preserve the recipient and sending channel. '
      + 'Nothing may be sent. Every rewrite returns to a person for review. The note is:\n' + input.note
    const claim = await claimThreadRunOrPend(tx, { agentId: agent.id, threadId: thread.id,
      pending: { actorContext, channelId: thread.channelId, interactive: true, messageId: message.id,
        promptOverride } })
    if (claim !== 'claimed') return
    const run = await tx.run.create({ data: { agentId: agent.id, threadId: thread.id,
      triggerMessageId: message.id, status: 'pending', promptOverride, replyPlacement: 'channel' } })
    const task = await tx.task.create({ data: { organizationId: item.request.organizationId, agentId: agent.id,
      runId: run.id, purpose: `Revise messages: ${item.request.title}`, status: 'inbox' } })
    await enqueueRunExecution(tx, { actorContext: withActionContext(actorContext, { taskId: parseTaskId(task.id) }),
      agentId: parseAgentId(agent.id), threadId: parseThreadId(thread.id), interactive: true,
      messageId: message.id, runId: parseRunId(run.id), taskId: parseTaskId(task.id), promptOverride,
    }, `outbox-rewrite:${message.id}`)
  })
}
