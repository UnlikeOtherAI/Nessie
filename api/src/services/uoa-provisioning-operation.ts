import { createHash } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { invalidateUoaLiveCaches } from '@nessie/runtime'
import { UoaRosterRejectedError, UoaRosterUnavailableError, type UoaProvisionedTeam } from '@nessie/team-admin'
import type { UoaCreationContract } from '@nessie/team-admin/uoa-org-provisioning'

export type ProvisioningRequestMeta = {
  requestId: string
  ipAddress: string | null
  userAgent: string | null
}
type ProvisioningInput = {
  action: string
  organizationId: string
  userId: string
  idempotencyKey: string
  name: string
  slug?: string
  resourceType: string
}
export type ProvisioningProgress = { externalOrgId: string; externalTeamId?: string }
export type ProvisioningRecovery = {
  origin: UoaCreationContract & { actorDigest: string }
  lookup: (operationKey: string) => Promise<UoaProvisionedTeam | null>
}

export const lockUserProvisioning = async (tx: Prisma.TransactionClient, userId: string): Promise<void> => {
  await tx.$executeRaw(Prisma.sql`
    SELECT pg_advisory_xact_lock(hashtextextended(${`nessie:org-provisioning:${userId}`}, 0))
  `)
}

/** Read legacy receipts without modifying their hash-chained bytes or expiring safety. */
export const findPriorProvisioning = async (
  tx: Prisma.TransactionClient,
  input: Pick<ProvisioningInput, 'action' | 'organizationId' | 'userId' | 'idempotencyKey'>,
): Promise<UoaProvisionedTeam | null> => {
  const prior = await tx.auditLog.findFirst({
    where: { organizationId: input.organizationId, action: input.action, actorId: input.userId,
      outcome: 'success', metadata: { path: ['idempotencyKey'], equals: input.idempotencyKey } },
    orderBy: { createdAt: 'desc' }, select: { metadata: true },
  })
  const metadata = prior?.metadata as Record<string, unknown> | null | undefined
  return typeof metadata?.externalOrgId === 'string' && typeof metadata.externalTeamId === 'string'
    ? { externalOrgId: metadata.externalOrgId, externalTeamId: metadata.externalTeamId } : null
}

const unresolved = () => new UoaRosterRejectedError('[uoa] provisioning outcome requires reconciliation',
  409, 'CREATION_LEGACY_UNRESOLVED')

/**
 * Persist dispatch intent and the verified original contract before UOA. A
 * contract-bound operation can recover or replay only its original key. Older
 * uncertain operations retain the read-only recovery path for known IDs.
 */
export const provisionOnce = async (
  prisma: PrismaClient,
  requestMeta: ProvisioningRequestMeta,
  input: ProvisioningInput,
  create: (remember: (progress: ProvisioningProgress) => Promise<void>, operationKey: string)
    => Promise<UoaProvisionedTeam>,
  recover?: (externalOrgId: string) => Promise<UoaProvisionedTeam>,
  recovery?: ProvisioningRecovery,
): Promise<UoaProvisionedTeam> => {
  const requestDigest = createHash('sha256').update(JSON.stringify({
    name: input.name, slug: input.slug ?? null, resourceType: input.resourceType,
  })).digest('hex')
  const claimed = await prisma.$transaction(async (tx) => {
    await lockUserProvisioning(tx, input.userId)
    const key = { organizationId: input.organizationId, userId: input.userId,
      action: input.action, idempotencyKey: input.idempotencyKey }
    const prior = await tx.uoaProvisioningOperation.findUnique({
      where: { organizationId_userId_action_idempotencyKey: key },
    })
    if (prior) {
      if (prior.requestDigest !== requestDigest) {
        throw new UoaRosterRejectedError('[uoa] creation input changed', 409, 'CREATION_KEY_CONFLICT')
      }
      if (prior.recoveryOrigin && (!recovery || Object.entries(recovery.origin)
        .some(([field, value]) => (prior.recoveryOrigin as Record<string, unknown>)[field] !== value))) {
        throw new UoaRosterRejectedError('[uoa] creation origin changed', 409, 'CREATION_REGISTRATION_CHANGED')
      }
      return { operation: prior, dispatch: false, legacy: null }
    }
    const legacy = await findPriorProvisioning(tx, input)
    if (legacy) return { operation: null, dispatch: false, legacy }
    const operation = await tx.uoaProvisioningOperation.create({ data: { ...key, requestDigest,
      ...(recovery ? { recoveryOrigin: recovery.origin } : {}) } })
    return { operation, dispatch: true, legacy: null }
  })
  if (claimed.legacy) return claimed.legacy
  const operation = claimed.operation!
  const remember = async (progress: ProvisioningProgress) => {
    await prisma.uoaProvisioningOperation.update({ where: { id: operation.id }, data: progress })
  }
  let team: UoaProvisionedTeam
  if (operation.recoveryOrigin && recovery) {
    const confirmed = await recovery.lookup(operation.id)
    if (confirmed) team = confirmed
    else {
      try { team = await create(remember, operation.id) }
      catch (error) {
        if (!(error instanceof UoaRosterUnavailableError)) throw error
        const recovered = await recovery.lookup(operation.id)
        if (!recovered) throw error
        team = recovered
      }
    }
    await remember(team)
  } else if (claimed.dispatch) {
    team = await create(remember, operation.id)
    await remember(team)
  } else if (operation.externalOrgId && operation.externalTeamId) {
    team = { externalOrgId: operation.externalOrgId, externalTeamId: operation.externalTeamId }
  } else if (operation.externalOrgId && recover) {
    team = await recover(operation.externalOrgId)
    await remember(team)
  } else {
    throw unresolved()
  }
  invalidateUoaLiveCaches()
  await prisma.$transaction(async (tx) => {
    const delivered = await tx.uoaProvisioningOperation.updateMany({
      where: { id: operation.id, auditDeliveredAt: null }, data: { auditDeliveredAt: new Date() },
    })
    if (delivered.count !== 1) return
    await writeAuditEntryInTransaction(tx, {
      organizationId: input.organizationId, actorType: 'user', actorId: input.userId,
      action: input.action, resourceType: input.resourceType,
      resourceId: input.resourceType === 'team' ? team.externalTeamId : team.externalOrgId,
      outcome: 'success', metadata: { idempotencyKey: input.idempotencyKey,
        operationId: operation.id, ...team }, ...requestMeta,
    })
  })
  return team
}
