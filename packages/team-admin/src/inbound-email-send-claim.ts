import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { normalizeMessageId } from '@nessie/agent-mail'

type Tx = Prisma.TransactionClient
type Recipient = { organizationId: string; teamId: string; mailbox: string; sender: string }
export type InboundEmailTurn = Recipient & { messageId: string }
type Ledger = { source: 'clients' | 'mailbox' | 'gmail'; requestId: string; connectionId?: string }
const hash = (value: string[]) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const canonical = (value: string) => value.trim().toLowerCase()
const recipientKey = (turn: Recipient) =>
  hash([turn.organizationId, turn.teamId, canonical(turn.mailbox), canonical(turn.sender)])
const turnKey = (turn: InboundEmailTurn) =>
  hash([recipientKey(turn), normalizeMessageId(turn.messageId) ?? ''])

/** Claims and takeover serialize on the same authority-scoped correspondence. */
export const lockInboundEmailRecipients = async (tx: Tx, recipients: readonly Recipient[]) => {
  for (const key of [...new Set(recipients.map(recipientKey))].sort()) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
  }
}

const stale = (updatedAt: Date) => Date.now() - updatedAt.getTime() >= 120_000

/** Reuse only a definitively unsent provider action. Pending, sent and uncertain actions retain their claim. */
const replaceable = async (tx: Tx, current: { source: string; requestId: string;
  connectionId: string | null; updatedAt: Date }) => {
  if (current.source === 'clients') {
    const row = await tx.commsMessage.findUnique({ where: { clientRequestId: current.requestId },
      select: { deliveryState: true } })
    return row?.deliveryState === 'failed'
  }
  if (!stale(current.updatedAt) || !current.connectionId) return false
  const where = { connectionId_clientRequestId: {
    connectionId: current.connectionId, clientRequestId: current.requestId,
  } }
  if (current.source === 'mailbox') {
    const row = await tx.mailboxSendAction.findUnique({ where, select: { state: true } })
    return row?.state === 'ready'
  }
  if (current.source === 'gmail') {
    const row = await tx.gmailDraftAction.findUnique({ where, select: { state: true } })
    return row?.state === 'draft' || row?.state === 'discarded'
  }
  return false
}

export const claimInboundEmailTurns = async (tx: Tx, turns: readonly InboundEmailTurn[], ledger: Ledger) => {
  if (turns.some(turn => !normalizeMessageId(turn.messageId))) return false
  await lockInboundEmailRecipients(tx, turns)
  const keys = [...new Set(turns.map(turnKey))]
  const existing = keys.length ? await tx.inboundEmailSendClaim.findMany({ where: { key: { in: keys } } }) : []
  for (const row of existing) {
    if (row.source === ledger.source && row.requestId === ledger.requestId) continue
    if (!await replaceable(tx, row)) return false
  }
  for (const turn of new Map(turns.map(turn => [turnKey(turn), turn])).values()) {
    const key = turnKey(turn)
    const data = { ...ledger, connectionId: ledger.connectionId ?? null }
    await tx.inboundEmailSendClaim.upsert({
      where: { key }, create: { key, organizationId: turn.organizationId, ...data }, update: data,
    })
  }
  return true
}

/** A previously reserved watch cannot overtake a person's takeover or another path's claim. */
export const watchMaySendInboundEmailTurn = async (
  tx: Tx, turn: InboundEmailTurn, conversationRoot: string, agentId: string, ledger?: Ledger,
) => {
  await lockInboundEmailRecipients(tx, [turn])
  const messageId = normalizeMessageId(turn.messageId)
  const root = normalizeMessageId(conversationRoot)
  if (!messageId || !root) return false
  const messages = await tx.commsMessage.findMany({ where: {
    kind: 'inbound', stream: { customerAddress: { equals: turn.sender, mode: 'insensitive' },
      endpoint: { organizationId: turn.organizationId, teamId: turn.teamId,
        provider: 'email', address: { equals: turn.mailbox, mode: 'insensitive' } } },
    OR: [{ rfcMessageId: { in: [messageId, root, `<${messageId}>`, `<${root}>`], mode: 'insensitive' } },
      { salesInReplyTo: root }, { salesReferences: { has: root } }],
  }, select: { rfcMessageId: true, replyClaimId: true, repliedAt: true,
    conversation: { select: { assignedUserId: true, automationPausedAt: true, replyOwnerAgentId: true } } } })
  if (messages.some(row => row.conversation.assignedUserId || row.conversation.automationPausedAt
    || row.conversation.replyOwnerAgentId && row.conversation.replyOwnerAgentId !== agentId
    || normalizeMessageId(row.rfcMessageId) === messageId && (row.replyClaimId || row.repliedAt))) return false
  return !ledger || await tx.inboundEmailSendClaim.count({ where: {
    key: turnKey(turn), source: ledger.source, requestId: ledger.requestId,
  } }) === 1
}

/** The Clients inbox can settle its copy from the watch's original provider receipt. */
export const inboundEmailWatchSentAt = async (tx: Tx, turn: InboundEmailTurn): Promise<Date | null> => {
  const claim = await tx.inboundEmailSendClaim.findUnique({ where: { key: turnKey(turn) } })
  if (!claim?.connectionId || claim.source === 'clients') return null
  const where = { connectionId_clientRequestId: {
    connectionId: claim.connectionId, clientRequestId: claim.requestId,
  } }
  const row = claim.source === 'mailbox'
    ? await tx.mailboxSendAction.findUnique({ where, select: { state: true, sentAt: true } })
    : await tx.gmailDraftAction.findUnique({ where, select: { state: true, sentAt: true } })
  return row?.state === 'sent' ? row.sentAt : null
}

export const lockClientsEmailTakeover = async (tx: Tx, conversationId: string) => {
  await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`
  const rows = await tx.commsConversationStream.findMany({ where: {
    conversationId, stream: { endpoint: { provider: 'email' } },
  }, select: { stream: { select: { customerAddress: true,
    endpoint: { select: { organizationId: true, teamId: true, address: true } } } } } })
  await lockInboundEmailRecipients(tx, rows.map(({ stream }) => ({ ...stream.endpoint,
    mailbox: stream.endpoint.address, sender: stream.customerAddress })))
}
