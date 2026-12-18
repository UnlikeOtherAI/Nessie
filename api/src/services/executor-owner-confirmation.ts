import type { Prisma, PrismaClient } from '@prisma/client'
import type { UoaOrgRequestDeps } from '@nessie/runtime'
import { ExecutorError, EXECUTOR_ERROR_CODES, renewExecutorOwnerInTransaction } from '@nessie/executor-manage'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { UoaSessionIdentitySchema } from '@nessie/schemas'
import { pairingAuthorityForActor } from './executor-pairing-identity.js'
import { attachExecutorOwnerGrant } from './executor-owner-grant.js'
import type { AgentGrantDeps } from './mcp-agent/agent-connection-grant.js'

type Database = PrismaClient | Prisma.TransactionClient
type OwnerProofRow = {
  id?: string; scopeKind?: 'private' | 'project' | 'organization'; organizationId: string; pairingUoaIdentity: unknown
}

function notFound(): never { throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Executor not found.') }
function signInAgain(): never {
  throw new ExecutorError(EXECUTOR_ERROR_CODES.FRESH_VERIFICATION_REQUIRED, 'Sign in to Nessie again, then confirm.')
}

/**
 * A captured proof (a sign-in's, or the computer's own grant) is usable while its encrypted custody is
 * live; UOA still decides each use. `signIn` admits only a person's own sign-in, never a program's grant.
 */
export const liveExecutorOwnerProof = async (db: Database, value: unknown, signIn = false): Promise<boolean> => {
  const identity = UoaSessionIdentitySchema.safeParse(value)
  if (!identity.success || identity.data.tokenVersion === null || !identity.data.assuranceCredentialId) return false
  const proof = await db.uoaAssuranceCredential.findUnique({ where: { id: identity.data.assuranceCredentialId },
    select: { kind: true, revokedAt: true, expiresAt: true } })
  return Boolean(proof && !proof.revokedAt && proof.expiresAt.getTime() > Date.now()
    && (!signIn || proof.kind === 'session'))
}

/**
 * Whether the computer's owner proof is missing or spent. Only a UOA-bound
 * organisation captures one; computers paired before capture existed have none.
 */
export const executorOwnerConfirmationNeeded = async (
  db: Database, executor: OwnerProofRow, currentIdentity?: UoaSessionIdentity,
): Promise<boolean> => {
  const organization = await db.organization.findUnique({ where: { id: executor.organizationId },
    select: { externalOrgId: true } })
  if (!organization?.externalOrgId) return false
  const privateComputer = executor.scopeKind !== 'project' && executor.scopeKind !== 'organization'
  const original = executor.id && privateComputer
    ? await db.executorPrivateSessionOwner.findUnique({ where: { executorId: executor.id },
    select: { invalidatedAt: true } }) : null
  if ((privateComputer && (!original || original.invalidatedAt))
    || !await liveExecutorOwnerProof(db, executor.pairingUoaIdentity)) return true
  const captured = UoaSessionIdentitySchema.safeParse(executor.pairingUoaIdentity)
  // The request has already passed live UOA admission. A newer token epoch for
  // this exact person/team invalidates the captured proof even before local expiry.
  // This read only exposes the fallback while verified session recovery is pending or unavailable.
  return Boolean(captured.success && currentIdentity && currentIdentity.tokenVersion !== null
    && captured.data.subject === currentIdentity.subject
    && captured.data.organizationId === currentIdentity.organizationId
    && captured.data.teamId === currentIdentity.teamId
    && captured.data.tokenVersion !== null && currentIdentity.tokenVersion > captured.data.tokenVersion)
}

/** Management detail exposes this state only to the stored pairing reference, never another administrator. */
export const executorOwnerConfirmationNeededForViewer = async (
  db: Database, actor: AuthorizedActionContext, executorId: string,
): Promise<boolean> => {
  if (actor.actor.actorType !== 'user') return false
  const row = await db.executor.findFirst({ where: { id: executorId, organizationId: actor.tenant.organizationId,
    pairingOwnerUserId: actor.actor.actorId },
  select: { id: true, organizationId: true, pairingUoaIdentity: true, scopeKind: true } })
  return row ? executorOwnerConfirmationNeeded(db, row, actor.actionContext.uoaIdentity) : false
}

/**
 * The pairing owner restores a computer whose owner proof is missing or spent, from any live sign-in
 * of their own: the same UOA person, organisation and team, verified like a pairing claim. The
 * sign-in used at pairing is not needed, so a pruned proof recovers without pairing again. It is
 * the explicit fallback when automatic recovery is unavailable. This path keeps a live proof
 * from the current UOA token epoch, so delegations bound to it keep their source. A replaced proof
 * becomes the computer's own grant (`attachExecutorOwnerGrant`) when this deployment issues them.
 */
export const confirmExecutorOwner = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, executorId: string, deps: UoaOrgRequestDeps = {},
  grants?: AgentGrantDeps,
): Promise<{ confirmed: true }> => {
  const userId = actor.actor.actorType === 'user' ? actor.actor.actorId : notFound()
  const executor = await prisma.executor.findFirst({ where: {
    id: executorId, organizationId: actor.tenant.organizationId, pairingOwnerUserId: userId,
    removedAt: null, status: { not: 'revoked' },
  } }) ?? notFound()
  const organization = await prisma.organization.findUnique({ where: { id: executor.organizationId },
    select: { externalOrgId: true } })
  if (organization?.externalOrgId === null && !actor.actionContext.uoaIdentity) {
    await prisma.$transaction(tx => renewExecutorOwnerInTransaction(tx, actor, executorId))
    return { confirmed: true }
  }
  // The existing owner generation keeps its history. An older computer can enroll
  // future starts explicitly, without adopting any retained history.
  const identity = actor.actionContext.uoaIdentity
  if (!identity || !await liveExecutorOwnerProof(prisma, identity, true)) signInAgain()
  // The same live UOA read a pairing claim makes, scoped to the selected team.
  const authority = await pairingAuthorityForActor(prisma, actor, deps)
  if (executor.pairingTeamId && !authority.options.teams.some((team) => team.id === executor.pairingTeamId)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
      'Switch to the team this computer is paired to, then confirm.')
  }
  const { ownerProofReplaced } = await prisma.$transaction(tx =>
    renewExecutorOwnerInTransaction(tx, authority.actorContext, executorId))
  if (ownerProofReplaced && grants) {
    await attachExecutorOwnerGrant(prisma, grants, executorId, { replaces: executor.pairingUoaIdentity })
  }
  return { confirmed: true }
}
