import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { UoaRevocationEventSchema, type UoaRevocationEvent } from '@nessie/schemas'
import { invalidateUoaLiveCaches } from './uoa-live-cache.js'

type ReceiptTransaction = Pick<Prisma.TransactionClient, 'uoaRevocationReceipt'>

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
    return { clientDomain: audience, eventId: event.id, event,
      eventHash: createHash('sha256').update(JSON.stringify(event)).digest('hex') }
  })
  await tx.uoaRevocationReceipt.createMany({ data: events, skipDuplicates: true })
  const stored = await tx.uoaRevocationReceipt.findMany({
    where: { clientDomain: audience, eventId: { in: events.map((event) => event.eventId) } },
    select: { eventId: true, eventHash: true },
  })
  const hashes = new Map(stored.map((event) => [event.eventId, event.eventHash]))
  if (events.some((event) => hashes.get(event.eventId) !== event.eventHash)) throw new UoaRevocationConflictError()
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
