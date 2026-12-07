import type { Prisma, PrismaClient } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { z } from 'zod'
import { createUoaSmsRuntime } from './sms-uoa-runtime.js'

export const SMS_PREPAID_RETIRE_TOPIC = 'comms.sms.prepaid-retire'
export const retireSmsPrepaidAuthority = async (tx: Prisma.TransactionClient, numberId: string,
  allocationId: string, retireHold: boolean, { grantsOnly = false } = {}) => {
  const operations = await tx.smsOperation.findMany({ where: { numberId, kind: 'prepaid',
    state: { in: ['pending', 'active'] } } })
  for (const operation of operations) {
    const binding = z.object({
      allocationId: z.string(), delegateId: z.string().nullable().optional(),
    }).parse(operation.input)
    if (binding.allocationId !== allocationId || (grantsOnly && !binding.delegateId)) continue
    await tx.smsOperation.update({ where: { id: operation.id }, data: { state: 'retiring',
      input: { ...(operation.input as Prisma.JsonObject), retireHold } } })
    await enqueueQueueJob(tx, { topic: SMS_PREPAID_RETIRE_TOPIC, payload: { operationId: operation.id },
      idempotencyKey: `sms-prepaid-retire:${operation.id}`, maxAttempts: 24 })
  }
}
export const recoverSmsPrepaidRetirement = async (prisma: PrismaClient, operationId: string,
  authority: Pick<NonNullable<ReturnType<typeof createUoaSmsRuntime>>, 'revokeGrant' | 'retireStanding'> | null = createUoaSmsRuntime()) => {
  const operation = await prisma.smsOperation.findUnique({ where: { id: operationId } })
  if (!operation || operation.kind !== 'prepaid' || operation.state !== 'retiring') return
  const binding = z.object({ grantId: z.string().nullable(), resourceId: z.string(), allocationId: z.string(),
    retireHold: z.boolean() }).parse(operation.input)
  const machine = authority
  if (!machine) throw new Error('SMS retirement authority unavailable')
  const consent = z.object({ delegateId: z.string().nullable() }).parse(operation.input)
  // UOA uses the consent operation UUID as the grant ID and tombstones missing grants.
  if (consent.delegateId) await machine.revokeGrant(binding.grantId ?? operation.id)
  if (binding.retireHold) await machine.retireStanding(binding.resourceId, binding.allocationId)
  await prisma.smsOperation.update({ where: { id: operation.id }, data: { state: 'retired' } })
}
