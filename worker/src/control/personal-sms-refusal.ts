import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { SmsE164, SmsInboundWebhook, resolveCommsSmsRuntime, sendPrivateSms, smsAgentPrepaidAuthority,
  smsAgentGrantAuthorized, smsReplyDependencies } from '@nessie/team-admin'

export const PERSONAL_SMS_UNVERIFIED_REPLY = 'This number accepts messages only from verified members of its team. '
  + 'Add and verify your phone number in your Nessie profile, then try again.'

/** One generic prepaid refusal per sender/allocation/UTC day; never infer identity from From. */
export const personalSmsRefusalKey = (allocationId: string, from: string, receivedAt: Date): string => {
  const hash = createHash('sha256').update(JSON.stringify([
    'personal-sms-refusal', allocationId, from, receivedAt.toISOString().slice(0, 10),
  ])).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

export const sendPersonalSmsRefusal = async (prisma: PrismaClient, receiptId: string): Promise<void> => {
  const receipt = await prisma.smsReceipt.findUnique({ where: { id: receiptId },
    include: { allocation: { include: { endpoint: true } } } })
  const allocation = receipt?.allocation
  if (!receipt || receipt.kind !== 'inbound' || receipt.senderAdmissionStatus !== 'denied'
    || !allocation || allocation.messagingSharedAt || receipt.personalOwnerSub !== allocation.personalOwnerSub
    || allocation.endedAt || allocation.endpoint.status !== 'active'
    || Date.now() - receipt.receivedAt.getTime() > 5 * 60_000) return
  const event = SmsInboundWebhook.parse(receipt.fields)
  if (!SmsE164.safeParse(event.From).success || event.OptOutType
    || (receipt.fields as Record<string, unknown>).nessieRecovered === 'true') return
  const endpoint = allocation.endpoint
  const delegate = await prisma.commsEndpointAgentAccess.findFirst({ where: { endpointId: endpoint.id, mode: 'auto' } })
  const runtime = resolveCommsSmsRuntime({ prisma, env: process.env, warn: () => undefined })
  if (!delegate || !runtime) return
  const authorize = async () => {
    const current = await prisma.smsAllocation.findUnique({ where: { id: allocation.id } })
    const access = await prisma.commsEndpointAgentAccess.findUnique({ where: { id: delegate.id } })
    return current?.endedAt === null && !current.messagingSharedAt
      && current.personalOwnerSub === allocation.personalOwnerSub
      && access?.mode === 'auto' && access.updatedAt.getTime() === delegate.updatedAt.getTime()
      && await smsAgentGrantAuthorized(prisma, { endpointId: endpoint.id,
        organizationId: endpoint.organizationId, grantedByUserId: delegate.grantedByUserId })
  }
  if (!await authorize()) return
  const prepaid = await smsAgentPrepaidAuthority(prisma, { organizationId: endpoint.organizationId,
    endpointId: endpoint.id, agentId: delegate.agentId, provider: runtime.provider })
  await sendPrivateSms({ prisma, provider: runtime.provider, prepaid, organizationId: endpoint.organizationId,
    teamId: endpoint.teamId, actorUserId: delegate.grantedByUserId, kind: 'personal_reply',
    numberId: allocation.numberId, destination: event.From, body: PERSONAL_SMS_UNVERIFIED_REPLY,
    dispatchId: personalSmsRefusalKey(allocation.id, event.From, receipt.receivedAt),
    authorizeDestination: async () => await authorize() && await smsReplyDependencies(runtime, {
      organizationId: endpoint.organizationId, prepaid,
    }).authorizeDestination({ numberId: allocation.numberId, address: event.From, countries: [] }),
  })
}
