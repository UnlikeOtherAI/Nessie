import type { PrismaClient } from '@prisma/client'
import { personalAssistantHomeKey,
  type AuthorizedActionContext, type ClientsManagementOperation } from '@nessie/schemas'
import { listOutboxEmailSenders, OutboxError, outboxAnswerableWhere, updateOutboxItemMessage } from '@nessie/team-admin'

type Outreach = Extract<ClientsManagementOperation['management'], { tool: 'clients_outreach_manage' }>['input']
type Action = Extract<Outreach, { action: 'outbox_senders' | 'outbox_drafts' | 'outbox_set_sender' }>

/** The management transport has admitted a live requesting person. Private results belong in their own assistant DM. */
export const privateOutboxManagement = async (db: PrismaClient, actor: AuthorizedActionContext,
  agentId: string, input: Action) => {
  const { organizationId, teamId } = actor.tenant
  const userId = actor.actor.actorId
  const channelId = actor.actionContext.channelId
  if (!teamId || !channelId || actor.actor.actorType !== 'user')
    throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Open your Personal Assistant in the selected team')
  const scope = { organizationId, teamId, userId, privateSenders: { kind: 'agent' as const, agentId } }
  const home = await db.channel.findFirst({ where: { id: channelId, organizationId,
    dmKey: personalAssistantHomeKey(scope), type: 'dm', systemChannelType: 'personal_assistant',
      deletedAt: null, archivedAt: null,
    members: { some: { userId }, every: { userId } }, agentBindings: { some: { agentId, agent: {
      agentKind: 'personal_assistant', systemManaged: true, deletedAt: null } } } }, select: { id: true } })
  if (!home) throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Open your Personal Assistant in the selected team')
  const editable = { ...outboxAnswerableWhere(scope), status: 'to_review' as const, channel: 'email' as const,
    followupConversationId: null }
  if (input.action === 'outbox_drafts') {
    const rows = await db.outboxItem.findMany({ where: { ...editable, id: { in: input.ids, gt: input.after } },
      orderBy: { id: 'asc' }, take: 51, select: { id: true, revision: true, subject: true, recipientAddress: true,
        emailSenderAddress: true, endpoint: { select: { address: true } } } })
    return { drafts: rows.slice(0, 50).map(r => ({ itemId: r.id, revision: r.revision, subject: r.subject,
      recipient: r.recipientAddress, from: r.emailSenderAddress ?? r.endpoint.address })),
      nextCursor: rows.length > 50 ? rows[49]!.id : null }
  }
  if (input.action === 'outbox_senders') {
    const senders = await listOutboxEmailSenders(db, scope)
    return { senders: senders.filter(s => s.privateMailbox).map(({ id, address, label }) => ({ id, address, label })) }
  }
  if (input.previousSignature && !input.signature)
    throw new OutboxError('OUTBOX_BODY_REQUIRED', 'Supply the replacement signature')
  return db.$transaction(async tx => {
    const senders = await listOutboxEmailSenders(tx, scope)
    if (!senders.some(s => s.privateMailbox && s.id === input.senderEndpointId))
      throw new OutboxError('OUTBOX_SENDER_UNAVAILABLE', 'This private mailbox is unavailable to your assistant')
    const drafts = [...input.drafts].sort((a, b) => a.itemId.localeCompare(b.itemId))
    const rows = await tx.outboxItem.findMany({ where: { ...editable, id: { in: drafts.map(d => d.itemId) } },
      select: { id: true, body: true, subject: true } })
    const byId = new Map(rows.map(row => [row.id, row]))
    for (const { itemId, expectedRevision } of drafts) {
      const row = byId.get(itemId)
      if (!row) throw new OutboxError('OUTBOX_NOT_ANSWERABLE', 'A selected email is no longer available for editing')
      let body = row.body
      if (input.signature && !body.trimEnd().endsWith(input.signature)) {
        if (input.previousSignature) {
          if (!body.trimEnd().endsWith(input.previousSignature))
            throw new OutboxError('OUTBOX_REVISION_CONFLICT', 'The previous signature does not match this draft')
          body = body.trimEnd().slice(0, -input.previousSignature.length)
        }
        body = body.trimEnd() + '\n\n' + input.signature
      }
      await updateOutboxItemMessage(tx, scope, itemId, { expectedRevision, message: {
        senderEndpointId: input.senderEndpointId, subject: row.subject ?? '', body } })
    }
    return { updated: drafts.length, status: 'to_review' as const }
  }, { timeout: 20_000 })
}
