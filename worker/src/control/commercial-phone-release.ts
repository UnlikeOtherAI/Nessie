import { Prisma, type PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import {
  advanceCommsEndpointFences, lockSmsNumber, retireSmsPrepaidAuthority,
  smsReadOwnedNumber, smsReleaseNumber, type SmsProviderContext,
} from '@nessie/team-admin'
import type { createCommercialClient } from '@nessie/runtime'
import type { CommercialEventV1 } from '@unlikeotherai/billing-statement-protocol'

type ReleaseRow = {
  resource_id: string; number_id: string; account_sid: string; phone_number_sid: string;
  state: 'dispatching' | 'uncertain' | 'provider_released' | 'ended'
}
export type CommercialPhoneDeps = {
  prisma: PrismaClient; authority: Pick<ReturnType<typeof createCommercialClient>, 'phoneRelease'>
  provider: SmsProviderContext
  endNumberBilling: (resourceId: string, reason: 'released') => Promise<void>
  readNumber?: typeof smsReadOwnedNumber; releaseNumber?: typeof smsReleaseNumber
  now?: () => number
}

/** Exact resource/number binding, fresh UOA verdict, and one durable logical provider operation. */
export const recoverCommercialPhoneRelease = async (
  deps: CommercialPhoneDeps, organizationId: string, externalOrgId: string,
  event: Pick<CommercialEventV1, 'category' | 'stage' | 'incident_id' | 'resource_id'>,
): Promise<void> => {
  if (event.category !== 'phone' || event.stage !== 'release_due' || !event.resource_id) return
  const { prisma } = deps
  const now = deps.now ?? Date.now
  const rows = await prisma.$queryRaw<ReleaseRow[]>`SELECT resource_id, number_id,
    account_sid, phone_number_sid, state FROM commercial_phone_releases
    WHERE organization_id = ${organizationId}::uuid AND incident_id = ${event.incident_id}`
  const prior = rows[0]
  if (prior?.state === 'ended') return
  if (prior && prior.resource_id !== event.resource_id) throw new Error('COMMERCIAL_PHONE_BINDING_CHANGED')
  const acquisition = await prisma.smsOperation.findFirst({ where: {
    id: event.resource_id, organizationId, kind: 'acquire', state: 'succeeded', numberId: { not: null },
  }, select: { numberId: true } })
  if (!acquisition?.numberId) throw new Error('COMMERCIAL_PHONE_RESOURCE_UNAVAILABLE')
  const number = await prisma.smsNumber.findFirst({ where: { id: acquisition.numberId, organizationId } })
  if (!number?.providerSid || number.accountSid !== deps.provider.config.accountSid
    || (prior && (prior.number_id !== number.id || prior.account_sid !== number.accountSid
      || prior.phone_number_sid !== number.providerSid))) throw new Error('COMMERCIAL_PHONE_BINDING_CHANGED')
  const token = randomUUID()
  const claimed = await prisma.$queryRaw<Array<{ incident_id: string }>>`
    INSERT INTO commercial_phone_releases
      (organization_id, incident_id, resource_id, number_id, account_sid, phone_number_sid,
        state, lease_token, lease_until)
    VALUES (${organizationId}::uuid, ${event.incident_id}, ${event.resource_id}, ${number.id}::uuid,
      ${number.accountSid}, ${number.providerSid}, 'dispatching', ${token}::uuid, NOW() + INTERVAL '5 minutes')
    ON CONFLICT (organization_id, incident_id) DO UPDATE SET
      lease_token = ${token}::uuid, lease_until = NOW() + INTERVAL '5 minutes'
      WHERE commercial_phone_releases.lease_until IS NULL OR commercial_phone_releases.lease_until <= NOW()
    RETURNING incident_id`
  if (!claimed.length) return
  try {

  // Lost DELETE response is settled from exact provider absence before asking for another verdict.
  // UOA may already stop emitting release_due after its own absence reconciliation.
  if (prior?.state !== 'provider_released') {
    const owned = await (deps.readNumber ?? smsReadOwnedNumber)(deps.provider, number.providerSid)
    if (owned && owned.phone_number !== number.number) throw new Error('COMMERCIAL_PHONE_BINDING_CHANGED')
    if (!owned && prior) {
      await recordProviderRelease(prisma, organizationId, event.incident_id, number.id)
    } else {
      if (!owned) throw new Error('COMMERCIAL_PHONE_RELEASE_WITHOUT_OPERATION')
      // A concurrent manual release or reallocation uses the exact same number/endpoint locks.
      try {
      const verdict = await deps.authority.phoneRelease(externalOrgId, event.incident_id)
      if (!verdict.authorized) return
      if (verdict.product !== 'nessie' || verdict.organisation_id !== externalOrgId
        || verdict.incident_id !== event.incident_id
        || verdict.resource_id !== event.resource_id || verdict.account_sid !== number.accountSid
        || verdict.phone_number_sid !== number.providerSid || Date.parse(verdict.valid_until) <= now()
        || Date.parse(verdict.valid_until) - now() > 10_000) throw new Error('COMMERCIAL_PHONE_VERDICT_INVALID')
      await prisma.$transaction(async tx => {
        await lockSmsNumber(tx, number.id)
        const current = await tx.smsNumber.findUniqueOrThrow({ where: { id: number.id } })
        if (current.providerSid !== number.providerSid || current.accountSid !== number.accountSid
          || current.organizationId !== organizationId || Date.parse(verdict.valid_until) <= now()) {
          throw new Error('COMMERCIAL_PHONE_BINDING_CHANGED')
        }
        const allocation = await tx.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null } })
        if (allocation) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
          await advanceCommsEndpointFences(tx, allocation.endpointId)
          await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
        }
        await tx.smsNumber.update({ where: { id: number.id }, data: {
          status: 'suspended', revision: { increment: 1 },
        } })
        if (Date.parse(verdict.valid_until) <= now()) throw new Error('COMMERCIAL_PHONE_VERDICT_EXPIRED')
        // The reversible fence remains transaction-local. Expiry/failure rolls it back; payment
        // arriving before a retry never leaves a still-owned provider number permanently suspended.
        await (deps.releaseNumber ?? smsReleaseNumber)(deps.provider, number.providerSid)
        await recordProviderReleaseInTransaction(tx, organizationId, event.incident_id, number.id)
      }, { timeout: 40_000 })
      } catch {
        await prisma.$executeRaw`UPDATE commercial_phone_releases SET state = 'uncertain'
          WHERE organization_id = ${organizationId}::uuid AND incident_id = ${event.incident_id}
            AND state = 'dispatching'`
        throw new Error('COMMERCIAL_PHONE_PROVIDER_UNCERTAIN')
      }
    }
  }
  // This dedicated UOA endpoint verifies provider absence, retains unpaid history, and is idempotent.
  await deps.endNumberBilling(event.resource_id, 'released')
  await prisma.$executeRaw`UPDATE commercial_phone_releases SET state = 'ended', ended_at = NOW()
    WHERE organization_id = ${organizationId}::uuid AND incident_id = ${event.incident_id}
      AND state = 'provider_released'`
  } finally {
    await prisma.$executeRaw`UPDATE commercial_phone_releases SET lease_token = NULL, lease_until = NULL
      WHERE organization_id = ${organizationId}::uuid AND incident_id = ${event.incident_id}
        AND lease_token = ${token}::uuid`
  }
}

const recordProviderRelease = async (prisma: PrismaClient, organizationId: string, incidentId: string,
  numberId: string): Promise<void> => {
  await prisma.$transaction(async tx => {
    await lockSmsNumber(tx, numberId)
    await recordProviderReleaseInTransaction(tx, organizationId, incidentId, numberId)
  })
}

const recordProviderReleaseInTransaction = async (
  tx: Prisma.TransactionClient, organizationId: string, incidentId: string, numberId: string,
): Promise<void> => {
    const updated = await tx.$executeRaw(Prisma.sql`UPDATE commercial_phone_releases
      SET state = 'provider_released', provider_released_at = COALESCE(provider_released_at, NOW())
      WHERE organization_id = ${organizationId}::uuid AND incident_id = ${incidentId}
        AND number_id = ${numberId}::uuid AND state IN ('dispatching', 'uncertain')`)
    if (!updated) return
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId, endedAt: null } })
    if (allocation) {
      await retireSmsPrepaidAuthority(tx, numberId, allocation.id, true)
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
      await advanceCommsEndpointFences(tx, allocation.endpointId)
      await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
    }
    await tx.smsNumber.update({ where: { id: numberId }, data: {
      status: 'released', routingReady: false, revision: { increment: 1 },
    } })
    await tx.smsAllocation.updateMany({ where: { numberId, endedAt: null }, data: { endedAt: new Date() } })
}
