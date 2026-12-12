import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { UoaRevocationEventSchema, type UoaRevocationEvent } from '@nessie/schemas'
import { invalidateUoaLiveCaches } from './uoa-live-cache.js'

type ReceiptTransaction = Pick<Prisma.TransactionClient, 'operationReceipt'>

export class UoaRevocationConflictError extends Error {
  constructor() { super('UOA_REVOCATION_EVENT_CONFLICT'); this.name = 'UoaRevocationConflictError' }
}

/** Shared by signed webhooks and authenticated pull. Receipt and cursor publication commit together. */
export const recordUoaRevocations = async (
  tx: ReceiptTransaction, audience: string, inputs: UoaRevocationEvent[],
): Promise<void> => {
  if (!inputs.length) return
  const events = inputs.map((input) => {
    const event = UoaRevocationEventSchema.parse(input)
    if (event.client_domain !== audience) throw new UoaRevocationConflictError()
    // Schema construction gives both transports one canonical key order.
    return {
      scopeKind: OPERATION_RECEIPT_SCOPE.UOA_REVOCATION_RECEIPT,
      scopeId: audience,
      operationKey: event.id,
      payload: event as unknown as Prisma.InputJsonValue,
      inputHash: createHash('sha256').update(JSON.stringify(event)).digest('hex'),
    }
  })
  await tx.operationReceipt.createMany({ data: events, skipDuplicates: true })
  const stored = await tx.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.UOA_REVOCATION_RECEIPT,
      scopeId: audience,
      operationKey: { in: events.map((event) => event.operationKey) },
    },
    select: { operationKey: true, inputHash: true },
  })
  const hashes = new Map(stored.map((event) => [event.operationKey, event.inputHash]))
  if (events.some((event) => hashes.get(event.operationKey) !== event.inputHash)) throw new UoaRevocationConflictError()
}

/** Local facts are transport receipts, never an imported membership directory. */
export const receiveUoaRevocation = async (
  prisma: PrismaClient, audience: string, event: UoaRevocationEvent,
): Promise<void> => {
  await prisma.$transaction((tx) => recordUoaRevocations(tx, audience, [event]))
  invalidateUoaLiveCaches(event.org_id)
}

export const uoaRevocationProofScope = (event: UoaRevocationEvent): Prisma.UoaAssuranceCredentialWhereInput => ({
  clientDomain: event.client_domain,
  ...(event.org_id ? { organizationId: event.org_id } : {}),
  ...(event.team_id ? { teamId: event.team_id } : {}),
  ...(event.user_id ? { subject: event.user_id } : {}),
  ...(event.connection_id ? { connectionId: event.connection_id } : {}),
})
