import type { PrismaClient } from '@prisma/client'
import { PhoneNumberType } from '@nessie/schemas'
import { z } from 'zod'
import { createUoaSmsRuntime } from './sms-uoa-runtime.js'
import { settleCommsReply } from './comms-reply-settlement.js'

export const SMS_FINANCIAL_RECOVERY_TOPIC = 'comms.sms.financial-recovery'
const Binding = z.object({ dispatchId: z.string().uuid(), fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  resourceId: z.string().uuid(), allocationId: z.string().uuid(), accountSid: z.string(),
  from: z.string(), to: z.string(), teamId: z.string().uuid(), maxSegments: z.number().int().min(1).max(100),
  grantId: z.string().nullable(), delegateId: z.string().nullable(),
  numberType: PhoneNumberType.default('mobile'),
  providerMessageId: z.string().regex(/^SM[a-fA-F0-9]{32}$/).optional() }).strict()

/** Persisted physical binding survives reassignment and expired human sessions. Never dispatches a message. */
export const recoverSmsFinancialOperation = async (prisma: PrismaClient, operationId: string,
  authority: Pick<NonNullable<ReturnType<typeof createUoaSmsRuntime>>, 'release' | 'receipt'> | null = createUoaSmsRuntime()) => {
  const operation = await prisma.smsOperation.findUnique({ where: { id: operationId } })
  if (!operation || !['send', 'profile_verification', 'call_proof_verification', 'personal_reply'].includes(operation.kind)
    || operation.state === 'succeeded') return
  const input = Binding.parse(operation.input)
  const { providerMessageId, ...binding } = input
  const machine = authority
  if (!machine) throw new Error('SMS recovery authority unavailable')
  const recoverable = await prisma.$transaction(async (tx) => {
    const fenced = await tx.smsOperation.updateMany({ where: { id: operation.id,
      state: { in: ['reserving', 'reserved'] } }, data: { state: 'no_dispatch' } })
    if (fenced.count && operation.kind === 'send') await settleCommsReply(tx, {
      clientRequestId: binding.dispatchId, deliveryState: 'failed',
      deliveryErrorCode: 'PREPAID_RECOVERY_CANCELLED' })
    return fenced.count > 0
  })
  if (operation.state === 'no_dispatch' || recoverable) {
    await machine.release(binding, null)
    await prisma.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded' } })
    return
  }
  const messageSid = operation.kind === 'profile_verification'
    || operation.kind === 'call_proof_verification' || operation.kind === 'personal_reply' ? providerMessageId
    : (await prisma.commsMessage.findUnique({ where: { clientRequestId: binding.dispatchId },
      select: { providerMessageId: true } }))?.providerMessageId
  if (!messageSid) {
    // A crash around the provider call cannot prove absence. Keep funds held and visible for reconciliation.
    throw new Error('SMS provider receipt remains uncertain')
  }
  const result = await machine.receipt(binding, messageSid)
  if (result.state !== 'settled') throw new Error('SMS final provider price remains pending')
  await prisma.smsOperation.update({ where: { id: operation.id }, data: { state: 'succeeded' } })
}

export const SMS_INBOUND_FINANCIAL_TOPIC = 'comms.sms.inbound-financial-recovery'
export const recoverSmsInboundFinancialReceipt = async (prisma: PrismaClient, receiptId: string,
  authority: Pick<NonNullable<ReturnType<typeof createUoaSmsRuntime>>, 'inboundReceipt'> | null = createUoaSmsRuntime()) => {
  const receipt = await prisma.smsReceipt.findUnique({ where: { id: receiptId }, include: { allocation: {
    include: { endpoint: { include: {
      organization: { select: { externalOrgId: true } },
      team: { select: { externalOrgId: true, externalTeamId: true } },
    } } },
  } } })
  if (!receipt || receipt.kind !== 'inbound' || !receipt.allocation) return
  const acquisition = await prisma.smsOperation.findFirst({ where: {
    numberId: receipt.allocation.numberId, kind: 'acquire', state: 'succeeded',
  } })
  const machine = authority
  if (!acquisition || !machine) throw new Error('Inbound SMS financial recovery unavailable')
  const previous = await prisma.smsOperation.findUnique({ where: { organizationId_key: {
    organizationId: acquisition.organizationId, key: receipt.id,
  } } })
  const original = previous ? z.object({ resourceId: z.string(), allocationId: z.string(), messageSid: z.string(),
    externalOrganizationId: z.string().nullable().optional(),
    externalTeamId: z.string().nullable().optional() }).parse(previous.input) : null
  if (original && (original.resourceId !== acquisition.id || original.allocationId !== receipt.allocation.id
    || original.messageSid !== receipt.messageSid)) throw new Error('Original inbound SMS binding changed')
  const endpoint = receipt.allocation.endpoint
  const externalOrganizationId = original?.externalOrganizationId ?? endpoint.organization.externalOrgId
  const externalTeamId = original?.externalTeamId
    ?? (endpoint.team.externalOrgId === externalOrganizationId ? endpoint.team.externalTeamId : null)
  const captured = { resourceId: acquisition.id, allocationId: receipt.allocation.id,
    messageSid: receipt.messageSid, externalOrganizationId, externalTeamId }
  await prisma.smsOperation.upsert({ where: { organizationId_key: {
    organizationId: acquisition.organizationId, key: receipt.id,
  } }, create: { organizationId: acquisition.organizationId, actorUserId: acquisition.actorUserId,
    numberId: receipt.allocation.numberId, key: receipt.id, kind: 'inbound_receipt', state: 'pending',
    input: captured }, update: { input: captured } })
  if (!externalOrganizationId || !externalTeamId) throw new Error('Original inbound SMS billing scope unavailable')
  const result = await machine.inboundReceipt(acquisition.id, receipt.allocation.id, receipt.messageSid,
    { organizationId: externalOrganizationId, teamId: externalTeamId })
  await prisma.smsOperation.update({ where: { organizationId_key: {
    organizationId: acquisition.organizationId, key: receipt.id,
  } }, data: { state: result.state } })
  if (result.state === 'pending' || result.state === 'reconciliation') {
    throw new Error('Inbound SMS final price remains pending')
  }
  // Preserve only operational recovery state, never a balance or charge.
}
