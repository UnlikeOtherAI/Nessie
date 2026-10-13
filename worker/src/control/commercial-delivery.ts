import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { resolveLiveEntitlementDecision, type LiveEntitlementDecision } from '@nessie/runtime'
import { createSystemAuthoredMessage, ensurePersonalAssistantHomeInTransaction } from '@nessie/team-admin'
import type { CommercialEventV1 } from '@unlikeotherai/billing-statement-protocol'

export type CommercialChannel = 'alert' | 'personal_assistant'
export type CommercialReceipt = { channel: CommercialChannel; receiptId: string; acknowledged: boolean }
export type CommercialRecipient = { userId: string; teamId: string; agentId: string }

/** Stable principal references only. Live UOA membership chooses the private home. */
export const resolveCommercialRecipient = async (
  prisma: PrismaClient, organizationId: string, recipientSub: string,
  resolve: typeof resolveLiveEntitlementDecision = resolveLiveEntitlementDecision,
): Promise<CommercialRecipient | null> => {
  const user = await prisma.user.findUnique({ where: { uoaSub: recipientSub }, select: { id: true } })
  if (!user) return null
  const live: LiveEntitlementDecision = await resolve(prisma,
    { organizationId, userId: user.id, allowStoredIdentity: true })
  if (live.status !== 'allowed' || live.entitlements.kind !== 'uoa'
    || !['owner', 'admin'].includes(live.entitlements.organizationRole)) return null
  const agent = await prisma.agent.findFirst({ where: {
    organizationId, agentKind: 'personal_assistant', systemManaged: true, deletedAt: null,
  }, select: { id: true }, orderBy: { createdAt: 'asc' } })
  if (!agent || !live.entitlements.teamIds.length) return null
  // Prefer an existing home, then a stable live team. Never the session's ambient project.
  const existing = await prisma.channel.findFirst({ where: {
    organizationId, systemChannelType: 'personal_assistant', members: { some: { userId: user.id } },
    project: { teamId: { in: [...live.entitlements.teamIds] } }, deletedAt: null,
  }, select: { project: { select: { teamId: true } } }, orderBy: { createdAt: 'asc' } })
  const teamId = existing?.project.teamId ?? [...live.entitlements.teamIds].sort()[0]
  return teamId ? { userId: user.id, teamId, agentId: agent.id } : null
}

export const commercialNoticeMetadata = (event: CommercialEventV1) => ({
  commercialNotice: { version: 1, key: 'payment_recovery', category: event.category,
    stage: event.stage, graceEndsAt: event.category === 'phone' && event.stage === 'final_warning'
      ? new Date(Math.max(Date.parse(event.grace_ends_at), Date.now() + 86400_000)).toISOString()
      : event.grace_ends_at, resourceId: event.resource_id,
    recoveryPath: '/admin/billing' },
})

/** Both surfaces commit with their acceptance receipts; no inference or queued delivery counts. */
export const deliverCommercialNotice = async (
  prisma: PrismaClient, organizationId: string, event: CommercialEventV1,
  recipientSub: string, recipient: CommercialRecipient,
): Promise<CommercialReceipt[]> => prisma.$transaction(async tx => {
  const key = `${organizationId}:${event.incident_id}:${recipientSub}:${event.stage}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`commercial-delivery:${key}`}))`
  const previous = await tx.$queryRaw<Array<{
    channel: CommercialChannel; receipt_id: string; acknowledged_at: Date | null
  }>>`SELECT channel, receipt_id, acknowledged_at FROM commercial_delivery_receipts
    WHERE organization_id = ${organizationId}::uuid AND incident_id = ${event.incident_id}
      AND recipient_sub = ${recipientSub} AND stage = ${event.stage}`
  const receipts = previous.map(row => ({ channel: row.channel,
    receiptId: row.receipt_id, acknowledged: row.acknowledged_at !== null }))
  const channels = event.channels.filter((channel): channel is CommercialChannel => channel !== 'email')
  if (channels.every(channel => receipts.some(receipt => receipt.channel === channel))) return receipts
  const home = await ensurePersonalAssistantHomeInTransaction(tx, { ...recipient, organizationId })
  const metadata = commercialNoticeMetadata(event)
  for (const channel of channels) {
    if (receipts.some(receipt => receipt.channel === channel)) continue
    let receiptId: string
    if (channel === 'personal_assistant') {
      const message = await createSystemAuthoredMessage(tx, {
        agentId: recipient.agentId, content: 'commercial.payment_recovery', role: 'assistant',
        threadId: home.threadId, followedByUserIds: [recipient.userId], metadata,
      })
      receiptId = message.id
    } else {
      receiptId = randomUUID()
      await tx.userAlert.create({ data: { id: receiptId, organizationId, userId: recipient.userId,
        billingTeamId: recipient.teamId, kind: 'billing_attention', metadata,
        actorAgentId: recipient.agentId, threadId: home.threadId, channelId: home.channelId,
        eventKey: `commercial:${event.incident_id}:${event.stage}`,
      } })
    }
    await tx.$executeRaw(Prisma.sql`INSERT INTO commercial_delivery_receipts
      (organization_id, incident_id, event_id, recipient_sub, stage, channel, receipt_id)
      VALUES (${organizationId}::uuid, ${event.incident_id}, ${event.event_id}, ${recipientSub},
        ${event.stage}, ${channel}, ${receiptId}::uuid)`)
    receipts.push({ channel, receiptId, acknowledged: false })
  }
  return receipts
})

export const markCommercialAcknowledged = async (
  prisma: PrismaClient, organizationId: string, event: CommercialEventV1,
  recipientSub: string, channel: CommercialChannel, receiptId: string,
): Promise<void> => {
  await prisma.$executeRaw`UPDATE commercial_delivery_receipts SET acknowledged_at = NOW()
    WHERE organization_id = ${organizationId}::uuid AND incident_id = ${event.incident_id}
      AND recipient_sub = ${recipientSub} AND stage = ${event.stage}
      AND channel = ${channel} AND receipt_id = ${receiptId}::uuid`
}
