import type { Prisma } from '@prisma/client'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { UoaSessionIdentitySchema } from '@nessie/schemas'
import { establishExecutorPrivateSessionOwner } from './executor-private-session-owner.js'
import { lockExecutorAssignmentAuthority } from './executor-private-assignment-authority.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { lockExecutorMutation } from './executor-access-mutations.js'

const unavailable = () => new ExecutorError(EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED,
  'Original computer ownership cannot be verified. Pair a new connection to continue.')

/**
 * The owner confirms with any live sign-in of their own: the same UOA person, organisation and
 * team the computer was paired to, from an unrevoked custody row in its current token epoch. The
 * sign-in used at pairing may have expired or been erased; it is not needed. A connected program's
 * grant is never a sign-in and never confirms. The owner generation and its history stay as they are.
 */
export const assertExecutorOwnerRenewal = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, executorId: string,
): Promise<void> => {
  // Consumes the caller's live UOA admission (revocation, token epoch, team membership) under lock.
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
  if (!owner || owner.invalidatedAt || !identity?.assuranceCredentialId || identity.tokenVersion === null
    || owner.ownerUserId !== actor.actor.actorId
    || owner.ownerUoaSubject !== identity.subject || owner.organizationId !== actor.tenant.organizationId
    || owner.externalOrgId !== executor.organization.externalOrgId || owner.externalOrgId !== identity.organizationId
    || owner.externalTeamId !== identity.teamId || owner.teamId !== actor.tenant.teamId
    || (executor.pairingTeamId !== owner.teamId && executor.pairingTeamId !== owner.externalTeamId)) {
    throw unavailable()
  }
  await tx.$queryRaw`SELECT id FROM uoa_assurance_credentials WHERE id = ${identity.assuranceCredentialId}::uuid FOR SHARE`
  const fresh = await tx.uoaAssuranceCredential.findUnique({ where: { id: identity.assuranceCredentialId } })
  if (!fresh || fresh.kind !== 'session' || fresh.revokedAt || fresh.expiresAt.getTime() <= Date.now()
    || fresh.subject !== owner.ownerUoaSubject || fresh.organizationId !== owner.externalOrgId
    || fresh.teamId !== owner.externalTeamId || fresh.tokenVersion !== identity.tokenVersion) throw unavailable()
}

/** Whether a computer's stored owner proof is spent: missing, revoked, expired, or from an older token epoch. */
const ownerProofSpent = async (tx: Prisma.TransactionClient, stored: unknown, identity: UoaSessionIdentity) => {
  const previous = UoaSessionIdentitySchema.safeParse(stored)
  const custody = previous.success && previous.data.assuranceCredentialId
    ? await tx.uoaAssuranceCredential.findUnique({ where: { id: previous.data.assuranceCredentialId },
      select: { revokedAt: true, expiresAt: true } }) : null
  const newerEpoch = previous.success && previous.data.tokenVersion !== null && identity.tokenVersion !== null
    && identity.tokenVersion > previous.data.tokenVersion
  return !custody || Boolean(custody.revokedAt) || custody.expiresAt.getTime() <= Date.now() || newerEpoch
}

/**
 * The explicit owner-confirmation writer; both validation and accepted transition share its locks.
 * `ownerProofReplaced` says the computer now holds the confirming sign-in's proof, which the API then
 * exchanges for the computer's own grant. A live proof from the current epoch is never replaced, so
 * delegations bound to it keep their source.
 */
export const renewExecutorOwnerInTransaction = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, executorId: string,
): Promise<{ ownerProofReplaced: boolean }> => {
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
    return { ownerProofReplaced: true }
  }
  if (current.scopeKind === 'private') await assertExecutorOwnerRenewal(tx, actor, executorId)
  if (!identity) return { ownerProofReplaced: false }
  if (!await ownerProofSpent(tx, current.pairingUoaIdentity, identity)) return { ownerProofReplaced: false }
  await tx.executor.update({ where: { id: executorId }, data: { pairingUoaIdentity: identity } })
  await writeAuditEntryInTransaction(tx, { action: 'executor.owner_confirmed', actorId: actor.actor.actorId,
    actorType: 'user', organizationId: actor.tenant.organizationId, outcome: 'success',
    requestId: actor.actionContext.requestId, resourceType: 'executor', resourceId: executorId })
  return { ownerProofReplaced: true }
}

/**
 * Swap a computer's owner sign-in proof for the grant UOA issued from it, so the computer's own
 * heartbeat, not that sign-in's deadline, keeps person-free uses alive. Refused, leaving the
 * proof in place, when the computer was revoked or removed or its proof changed meanwhile.
 */
export const replaceExecutorOwnerProofWithGrant = async (
  tx: Prisma.TransactionClient, executorId: string, input: { sessionCustodyId: string; grant: UoaSessionIdentity },
): Promise<boolean> => {
  const grantId = input.grant.assuranceCredentialId
  if (!grantId) return false
  await lockExecutorMutation(tx, executorId)
  const executor = await tx.executor.findUnique({ where: { id: executorId },
    select: { pairingUoaIdentity: true, removedAt: true, status: true, scopeKind: true } })
  const current = UoaSessionIdentitySchema.safeParse(executor?.pairingUoaIdentity)
  if (!executor || executor.removedAt || executor.status === 'revoked' || executor.scopeKind !== 'private'
    || !current.success || current.data.assuranceCredentialId !== input.sessionCustodyId
    || current.data.subject !== input.grant.subject || current.data.organizationId !== input.grant.organizationId
    || current.data.teamId !== input.grant.teamId || current.data.tokenVersion !== input.grant.tokenVersion) {
    return false
  }
  const grant = await tx.uoaAssuranceCredential.findUnique({ where: { id: grantId },
    select: { kind: true, revokedAt: true } })
  if (grant?.kind !== 'agent_grant' || grant.revokedAt) return false
  await tx.executor.update({ where: { id: executorId }, data: { pairingUoaIdentity: input.grant } })
  return true
}
