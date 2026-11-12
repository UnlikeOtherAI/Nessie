import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { UoaSessionIdentitySchema } from '@nessie/schemas'
import { establishExecutorPrivateSessionOwner, originalExecutorOwnerEvidence } from './executor-private-session-owner.js'
import { lockExecutorAssignmentAuthority } from './executor-private-assignment-authority.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { lockExecutorMutation } from './executor-access-mutations.js'

const unavailable = () => new ExecutorError(EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED,
  'Original computer ownership cannot be verified. Pair a new connection to continue.')

/** Explicit renewal may rotate live custody within a proven original family; never adopt a UUID. */
export const assertExecutorOwnerRenewal = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, executorId: string,
): Promise<void> => {
  await lockExecutorAssignmentAuthority(tx, actor)
  const executor = await tx.executor.findUnique({ where: { id: executorId }, include: {
    privateSessionOwner: true, organization: { select: { externalOrgId: true } },
  } })
  if (!executor || actor.actor.actorType !== 'user' || executor.pairingOwnerUserId !== actor.actor.actorId
    || executor.organizationId !== actor.tenant.organizationId || executor.removedAt || executor.status === 'revoked') {
    throw unavailable()
  }
  if (executor.organization.externalOrgId === null && !actor.actionContext.uoaIdentity) return
  const owner = executor.privateSessionOwner, identity = actor.actionContext.uoaIdentity
  const previous = UoaSessionIdentitySchema.safeParse(executor.pairingUoaIdentity)
  if (!owner || owner.invalidatedAt || !identity?.assuranceCredentialId || !previous.success
    || !previous.data.assuranceCredentialId || owner.ownerUserId !== actor.actor.actorId
    || owner.ownerUoaSubject !== identity.subject || owner.organizationId !== actor.tenant.organizationId
    || owner.externalOrgId !== executor.organization.externalOrgId || owner.externalOrgId !== identity.organizationId
    || owner.externalTeamId !== identity.teamId || owner.teamId !== actor.tenant.teamId
    || (executor.pairingTeamId !== owner.teamId && executor.pairingTeamId !== owner.externalTeamId)
    || previous.data.subject !== owner.ownerUoaSubject || previous.data.organizationId !== owner.externalOrgId
    || previous.data.teamId !== owner.externalTeamId || !await originalExecutorOwnerEvidence(tx, owner)) {
    throw unavailable()
  }
  const refs = [owner.originalAssuranceCredentialId,
    previous.data.assuranceCredentialId, identity.assuranceCredentialId]
  await tx.$queryRaw`SELECT id FROM uoa_assurance_credentials WHERE id = ANY(${refs}::uuid[]) ORDER BY id FOR SHARE`
  const original = await tx.uoaAssuranceCredential.findUnique({ where: { id: owner.originalAssuranceCredentialId } })
  const fresh = await tx.uoaAssuranceCredential.findUnique({ where: { id: identity.assuranceCredentialId } })
  if (!original || !fresh || fresh.revokedAt || fresh.expiresAt.getTime() <= Date.now()
    || fresh.subject !== owner.ownerUoaSubject || fresh.organizationId !== owner.externalOrgId
    || fresh.teamId !== owner.externalTeamId || fresh.tokenVersion !== identity.tokenVersion) throw unavailable()
  // A same-subject login is not continuity. Only the original live credential,
  // or a live replacement in the same non-null custody family/connection, proves it.
  if (fresh.id !== original.id && (!original.familyId || !original.connectionId
    || fresh.familyId !== original.familyId || fresh.connectionId !== original.connectionId
    || fresh.clientDomain !== original.clientDomain)) throw unavailable()
}

/** The explicit owner-confirmation writer; both validation and accepted transition share its locks. */
export const renewExecutorOwnerInTransaction = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, executorId: string,
): Promise<void> => {
  await lockExecutorMutation(tx, executorId)
  await lockExecutorAssignmentAuthority(tx, actor)
  const current = await tx.executor.findUnique({ where: { id: executorId }, include: { privateSessionOwner: true } })
  if (!current || actor.actor.actorType !== 'user' || current.pairingOwnerUserId !== actor.actor.actorId
    || current.organizationId !== actor.tenant.organizationId || current.removedAt || current.status === 'revoked') {
    throw unavailable()
  }
  const identity = actor.actionContext.uoaIdentity
  if (identity && current.scopeKind === 'private' && !current.privateSessionOwner) {
    // Explicitly enroll future managed starts. This creates no admission for pre-existing history.
    const captured = UoaSessionIdentitySchema.safeParse(current.pairingUoaIdentity)
    if (!captured.success || captured.data.subject !== identity.subject
      || captured.data.organizationId !== identity.organizationId || captured.data.teamId !== identity.teamId) {
      throw unavailable()
    }
    await tx.executor.update({ where: { id: executorId }, data: { pairingUoaIdentity: identity } })
    await establishExecutorPrivateSessionOwner(tx, actor, executorId)
    await writeAuditEntryInTransaction(tx, { action: 'executor.session_owner_enrolled', actorId: actor.actor.actorId,
      actorType: 'user', organizationId: actor.tenant.organizationId, outcome: 'success',
      requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: executorId })
    return
  }
  if (current.scopeKind === 'private') await assertExecutorOwnerRenewal(tx, actor, executorId)
  if (!identity) return
  const previous = UoaSessionIdentitySchema.safeParse(current.pairingUoaIdentity)
  const custody = previous.success && previous.data.assuranceCredentialId
    ? await tx.uoaAssuranceCredential.findUnique({ where: { id: previous.data.assuranceCredentialId },
      select: { revokedAt: true, expiresAt: true } }) : null
  const newerEpoch = previous.success && previous.data.tokenVersion !== null && identity.tokenVersion !== null
    && identity.tokenVersion > previous.data.tokenVersion
  if (custody && !custody.revokedAt && custody.expiresAt.getTime() > Date.now() && !newerEpoch) return
  await tx.executor.update({ where: { id: executorId }, data: { pairingUoaIdentity: identity } })
  await writeAuditEntryInTransaction(tx, { action: 'executor.owner_confirmed', actorId: actor.actor.actorId,
    actorType: 'user', organizationId: actor.tenant.organizationId, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: executorId })
}
