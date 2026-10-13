import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  advanceCommsEndpointFences, lockSmsNumber, dispatchSmsReleaseOperation, reconcileSmsReleaseOperation,
  smsReadOwnedNumber, smsReleaseNumber, type SmsProviderContext,
} from '@nessie/team-admin'
import type { createCommercialClient } from '@nessie/runtime'
import type { CommercialEventV1, PhoneReleaseVerdictV1 } from '@unlikeotherai/billing-statement-protocol'

export type CommercialPhoneDeps = {
  prisma: PrismaClient; authority: Pick<ReturnType<typeof createCommercialClient>, 'phoneRelease'>
  provider: SmsProviderContext
  endNumberBilling: (resourceId: string, reason: 'released' | 'acquisition_unavailable') => Promise<void>
  readNumber?: typeof smsReadOwnedNumber; releaseNumber?: typeof smsReleaseNumber
  now?: () => number
}
const Binding = z.object({ commercial: z.object({ incidentId: z.string(), resourceId: z.string(),
  accountSid: z.string(), providerSid: z.string() }), priorStatus: z.string(),
  fencedRevision: z.number().int().optional(), priorEndpointId: z.string().nullable().optional(),
  endpointFenceVersion: z.string().regex(/^\d+$/).nullable().optional(),
  priorEndpointStatus: z.enum(['active', 'read_only', 'disconnected']).nullable().optional() })

/** The commercial principal enters the same durable operation/dispatch/reconcile core as human release. */
export const recoverCommercialPhoneRelease = async (
  deps: CommercialPhoneDeps, organizationId: string, externalOrgId: string,
  event: Pick<CommercialEventV1, 'category' | 'stage' | 'incident_id' | 'resource_id'>,
): Promise<void> => {
  if (event.category !== 'phone' || event.stage !== 'release_due' || !event.resource_id) return
  const { prisma } = deps
  const now = deps.now ?? Date.now
  const keyHash = createHash('md5').update(`${organizationId}:${event.incident_id}`).digest('hex')
  const key = `${keyHash.slice(0, 8)}-${keyHash.slice(8, 12)}-${keyHash.slice(12, 16)}-`
    + `${keyHash.slice(16, 20)}-${keyHash.slice(20)}`
  const previous = await prisma.smsOperation.findUnique({ where: { organizationId_key: { organizationId, key } } })
  const acquisition = await prisma.smsOperation.findFirst({ where: {
    id: event.resource_id, organizationId, kind: 'acquire', state: 'succeeded', numberId: { not: null },
  }, select: { numberId: true } })
  if (!acquisition?.numberId) throw new Error('COMMERCIAL_PHONE_RESOURCE_UNAVAILABLE')
  const number = await prisma.smsNumber.findFirst({ where: { id: acquisition.numberId, organizationId } })
  if (!number?.providerSid || number.accountSid !== deps.provider.config.accountSid) {
    throw new Error('COMMERCIAL_PHONE_BINDING_CHANGED')
  }
  if (previous) {
    const binding = Binding.parse(previous.input)
    if (previous.kind !== 'release' || previous.numberId !== number.id
      || binding.commercial.incidentId !== event.incident_id || binding.commercial.resourceId !== event.resource_id
      || binding.commercial.accountSid !== number.accountSid || binding.commercial.providerSid !== number.providerSid) {
      throw new Error('COMMERCIAL_PHONE_BINDING_CHANGED')
    }
  }
  const audit = (tx: Prisma.TransactionClient, action: string, numberId: string) =>
    writeAuditEntryInTransaction(tx, { organizationId, actorType: 'service', actorId: 'commercial-worker',
      action: `sms.${action}`, resourceType: 'sms', resourceId: numberId,
      outcome: 'success', requestId: randomUUID() })
  const core = { ...deps, audit, billingResourceId: event.resource_id }
  if (previous && ['dispatching', 'uncertain', 'released_billing_pending', 'succeeded'].includes(previous.state)) {
    // A fresh paid answer or provider presence cannot disprove an in-flight DELETE.
    await reconcileSmsReleaseOperation(core, organizationId, previous.id)
    return
  }
  const owned = await (deps.readNumber ?? smsReadOwnedNumber)(deps.provider, number.providerSid)
  if (!owned || owned.phone_number !== number.number) throw new Error('COMMERCIAL_PHONE_BINDING_CHANGED')
  const valid = (verdict: PhoneReleaseVerdictV1) => verdict.product === 'nessie'
    && verdict.organisation_id === externalOrgId && verdict.incident_id === event.incident_id
    && verdict.resource_id === event.resource_id && verdict.account_sid === number.accountSid
    && verdict.phone_number_sid === number.providerSid && Date.parse(verdict.valid_until) > now()
    && Date.parse(verdict.valid_until) - now() <= 10_000
  const verdict = await deps.authority.phoneRelease(externalOrgId, event.incident_id)
  if (!verdict.authorized) return
  if (!valid(verdict)) throw new Error('COMMERCIAL_PHONE_VERDICT_INVALID')
  const claimed = await prisma.$transaction(async tx => {
    await lockSmsNumber(tx, number.id)
    const current = await tx.smsNumber.findUniqueOrThrow({ where: { id: number.id } })
    const concurrent = await tx.smsOperation.findUnique({ where: { organizationId_key: { organizationId, key } } })
    if (concurrent && concurrent.state !== 'failed') return null
    if (current.providerSid !== number.providerSid || current.accountSid !== number.accountSid
      || current.organizationId !== organizationId || ['suspended', 'released'].includes(current.status)
      || !valid(verdict)) throw new Error('COMMERCIAL_PHONE_BINDING_CHANGED')
    const allocation = await tx.smsAllocation.findFirst({ where: { numberId: number.id, endedAt: null },
      include: { endpoint: { select: { status: true } } } })
    let endpointFenceVersion: string | null = null
    if (allocation) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${allocation.endpointId}))`
      await advanceCommsEndpointFences(tx, allocation.endpointId)
      await tx.commsEndpoint.update({ where: { id: allocation.endpointId }, data: { status: 'read_only' } })
      const versions = await tx.$queryRaw<Array<{ version: string }>>`SELECT xmin::text AS version
        FROM comms_endpoints WHERE id = ${allocation.endpointId}::uuid`
      endpointFenceVersion = versions[0]?.version ?? null
    }
    await tx.smsNumber.update({ where: { id: number.id }, data: { status: 'suspended', revision: { increment: 1 } } })
    const input = { commercial: { incidentId: event.incident_id, resourceId: event.resource_id!,
      accountSid: number.accountSid, providerSid: number.providerSid! },
      priorStatus: current.status, fencedRevision: current.revision + 1,
      endpointFenceVersion,
      priorEndpointId: allocation?.endpointId ?? null, priorEndpointStatus: allocation?.endpoint.status ?? null }
    const operation = concurrent
      ? await tx.smsOperation.update({ where: { id: concurrent.id }, data: { state: 'dispatching', errorCode: null, input } })
      : await tx.smsOperation.create({ data: { id: key, organizationId, numberId: number.id,
        actorUserId: null, key, kind: 'release', state: 'dispatching', input } })
    await audit(tx, 'number.release.claim', number.id)
    return operation
  })
  if (!claimed) return
  const binding = Binding.parse(claimed.input)
  await dispatchSmsReleaseOperation({ ...core,
    beforeDispatch: async () => {
      // Re-read latest payment/warnings after local claim and immediately before provider egress.
      const fresh = await deps.authority.phoneRelease(externalOrgId, event.incident_id)
      if (!fresh.authorized || !valid(fresh)) throw new Error('COMMERCIAL_PHONE_NO_DISPATCH')
    },
    restoreDefiniteFailure: async (tx, numberId) => {
      const current = await tx.smsNumber.findUniqueOrThrow({ where: { id: numberId } })
      if (current.status !== 'suspended' || current.revision !== binding.fencedRevision) return
      await tx.smsNumber.update({ where: { id: numberId }, data: {
        status: binding.priorStatus, revision: { increment: 1 },
      } })
      if (binding.priorEndpointId && binding.priorEndpointStatus && binding.endpointFenceVersion) {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${binding.priorEndpointId}))`
        const allocation = await tx.smsAllocation.findFirst({ where: {
          numberId, endedAt: null, endpointId: binding.priorEndpointId,
        } })
        if (allocation) await tx.$executeRaw`UPDATE comms_endpoints SET
          status = ${binding.priorEndpointStatus}::"CommsEndpointStatus", updated_at = NOW()
          WHERE id = ${binding.priorEndpointId}::uuid AND status = 'read_only'::"CommsEndpointStatus"
            AND xmin::text = ${binding.endpointFenceVersion}`
      }
    },
  }, { numberId: number.id, operationId: claimed.id, providerSid: number.providerSid })
}
