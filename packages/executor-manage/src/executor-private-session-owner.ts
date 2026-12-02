import { Prisma, type PrismaClient } from '@prisma/client'
import { createHash } from 'node:crypto'
import { consumeActorHumanAuthority, captureHumanAuthorityReference } from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { lockExecutorAssignmentAuthority } from './executor-private-assignment-authority.js'
import { executorInSelectedTeamWhere } from './executor-team-scope.js'

type Client = PrismaClient | Prisma.TransactionClient
export type ExecutorPrivateOwnerPurpose = 'read' | 'control'
const humanId = (actor: AuthorizedActionContext) => actor.actor.actorType === 'user'
  ? actor.actor.actorId : actor.actionContext.effectiveUserId
const actorKey = (actor: AuthorizedActionContext) => JSON.stringify(captureHumanAuthorityReference(actor))
const exact = (value: string | null | undefined): value is string => Boolean(value && value === value.trim())

export type ExecutorPrivateOwnerScope = {
  executorId: string; userId: string; organizationId: string; teamId: string
  generationId: string | null; subject: string | null
  authorizationRevision: number; connectionEpoch: string
  purpose: ExecutorPrivateOwnerPurpose
}

class OriginalOwnerReceipt {
  readonly #actor: string
  readonly #source: string
  readonly #scope: ExecutorPrivateOwnerScope
  readonly #expiresAt = Date.now() + 30_000
  constructor(actor: AuthorizedActionContext, source: string, scope: ExecutorPrivateOwnerScope) {
    this.#actor = actorKey(actor)
    this.#source = source
    this.#scope = Object.freeze({ ...scope })
  }
  read(actor: AuthorizedActionContext, executorId: string, purpose: ExecutorPrivateOwnerPurpose,
    source?: string): ExecutorPrivateOwnerScope | null {
    return this.#expiresAt > Date.now() && this.#actor === actorKey(actor)
      && purpose === this.#scope.purpose
      && executorId === this.#scope.executorId && (source === undefined || source === this.#source)
      ? this.#scope : null
  }
}
export type PreparedExecutorPrivateSessionOwner = OriginalOwnerReceipt

export const executorOriginalCustodyDigest = (proof: {
  id: string; subject: string; organizationId: string; teamId: string; tokenVersion: number
  familyId: string | null; connectionId: string | null; clientDomain: string | null; assuranceId: string
}) => createHash('sha256').update(JSON.stringify([proof.id, proof.subject, proof.organizationId, proof.teamId,
  proof.tokenVersion, proof.familyId, proof.connectionId, proof.clientDomain, proof.assuranceId])).digest('hex')

/** This historical reference proves scope only. It never spends a retired credential. */
export const originalExecutorOwnerEvidence = async (
  db: Client, owner: { ownerUoaSubject: string; externalOrgId: string; externalTeamId: string
    originalAssuranceCredentialId: string; originalCustodyDigest: string },
): Promise<boolean> => {
  const proof = await db.uoaAssuranceCredential.findUnique({ where: { id: owner.originalAssuranceCredentialId },
    select: { id: true, subject: true, organizationId: true, teamId: true, tokenVersion: true,
      familyId: true, connectionId: true, clientDomain: true, assuranceId: true } })
  return Boolean(proof && proof.subject === owner.ownerUoaSubject && proof.organizationId === owner.externalOrgId
    && proof.teamId === owner.externalTeamId && executorOriginalCustodyDigest(proof) === owner.originalCustodyDigest)
}

/**
 * Control binds to the owner, not to one login (docs/standards/uoa-session-assurance.md#saved-proofs-name-a-person).
 * Any live sign-in of the owner that passed live admission above controls their computer, so a phone or a
 * second browser does too, and the sign-in used at pairing may expire or be erased. A program's grant
 * is never a sign-in: only a grant one of the owner's own computers holds, which ticket work stands in
 * with, controls. Revocation, a token-epoch bump and removal from the team are the admission's to refuse.
 */
const ownerCustodyMayControl = async (db: Client, input: {
  userId: string; organizationId: string; identity: UoaSessionIdentity
}): Promise<boolean> => {
  const { identity } = input
  if (!identity.assuranceCredentialId || identity.tokenVersion === null) return false
  const custody = await db.uoaAssuranceCredential.findUnique({ where: { id: identity.assuranceCredentialId },
    select: { kind: true, allTeams: true, subject: true, organizationId: true, teamId: true,
      tokenVersion: true, expiresAt: true, revokedAt: true } })
  if (!custody || custody.revokedAt || custody.expiresAt.getTime() <= Date.now() || custody.allTeams
    || custody.subject !== identity.subject || custody.organizationId !== identity.organizationId
    || custody.teamId !== identity.teamId || custody.tokenVersion !== identity.tokenVersion) return false
  if (custody.kind === 'session') return true
  if (custody.kind !== 'agent_grant') return false
  return Boolean(await db.executor.findFirst({ where: { pairingOwnerUserId: input.userId,
    organizationId: input.organizationId, scopeKind: 'private', removedAt: null, status: { not: 'revoked' },
    pairingUoaIdentity: { path: ['assuranceCredentialId'], equals: identity.assuranceCredentialId } },
  select: { id: true } }))
}

const loadOriginalOwner = async (db: Client, actor: AuthorizedActionContext, executorId: string,
  purpose: ExecutorPrivateOwnerPurpose) => {
  const userId = humanId(actor), teamId = actor.tenant.teamId
  if (!userId || !teamId) return null
  const executor = await db.executor.findFirst({ where: { id: executorId, organizationId: actor.tenant.organizationId,
    pairingOwnerUserId: userId, scopeKind: 'private', removedAt: null, status: { not: 'revoked' },
    AND: [await executorInSelectedTeamWhere(db, actor.tenant)] },
  select: { id: true, organizationId: true, pairingTeamId: true, pairingUoaIdentity: true,
    machinePublicKey: true, activeConnectionEpoch: true, authorizationRevision: true,
    organization: { select: { externalOrgId: true } }, privateSessionOwner: true } })
  if (!executor) return null
  const [principal, team] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { uoaSub: true } }),
    db.team.findFirst({ where: { id: teamId, systemManaged: false,
      project: { organizationId: executor.organizationId } },
    select: { id: true, externalOrgId: true, externalTeamId: true } }),
  ])
  if (!principal || !team) return null
  const scope: ExecutorPrivateOwnerScope = { executorId, userId, organizationId: executor.organizationId,
    teamId, generationId: null, subject: null, authorizationRevision: executor.authorizationRevision,
    connectionEpoch: String(executor.activeConnectionEpoch), purpose }
  if (executor.organization.externalOrgId === null) {
    if (actor.actionContext.uoaIdentity || principal.uoaSub !== null || team.externalOrgId !== null
      || team.externalTeamId !== null || executor.privateSessionOwner) return null
    const admitted = await db.organizationMember.findFirst({ where: { organizationId: executor.organizationId,
      userId, deactivatedAt: null }, select: { id: true } })
    return admitted ? { scope, source: JSON.stringify([executor, team, principal],
      (_key, value: unknown) => typeof value === 'bigint' ? String(value) : value) } : null
  }
  const owner = executor.privateSessionOwner, identity = actor.actionContext.uoaIdentity
  if (!owner || owner.invalidatedAt || !exact(executor.organization.externalOrgId)
    || owner.organizationId !== executor.organizationId || owner.externalOrgId !== executor.organization.externalOrgId
    || owner.ownerUserId !== userId || owner.ownerUoaSubject !== principal.uoaSub
    || owner.teamId !== teamId || owner.externalOrgId !== team.externalOrgId
    || owner.externalTeamId !== team.externalTeamId
    || (executor.pairingTeamId !== owner.teamId && executor.pairingTeamId !== owner.externalTeamId)
    || identity?.subject !== owner.ownerUoaSubject || identity.organizationId !== owner.externalOrgId
    || identity.teamId !== owner.externalTeamId) return null
  const decision = await consumeActorHumanAuthority(db, actor)
  if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
    || !decision.entitlements.teamIds.includes(teamId)) return null
  if (purpose === 'control' && !await ownerCustodyMayControl(db, {
    userId, organizationId: executor.organizationId, identity })) return null
  return { scope: { ...scope, generationId: owner.generationId, subject: owner.ownerUoaSubject },
    source: JSON.stringify([executor, team, principal], (_key, value: unknown) => typeof value === 'bigint' ? String(value) : value) }
}

/** Fresh general admission is necessary but cannot mint an original-owner receipt. */
export const prepareExecutorPrivateSessionOwner = async (
  db: Client, actor: AuthorizedActionContext, executorId: string,
  purpose: ExecutorPrivateOwnerPurpose = 'control',
): Promise<PreparedExecutorPrivateSessionOwner | null> => {
  const original = await loadOriginalOwner(db, actor, executorId, purpose)
  return original ? new OriginalOwnerReceipt(actor, original.source, original.scope) : null
}

/** Reconsume under effect/reference locks. The receipt never crosses JSON or a process boundary. */
export const consumeExecutorPrivateSessionOwner = async (
  db: Client, actor: AuthorizedActionContext, executorId: string,
  prepared: PreparedExecutorPrivateSessionOwner | null | undefined,
  purpose: ExecutorPrivateOwnerPurpose = 'control',
): Promise<ExecutorPrivateOwnerScope | null> => {
  if (!(prepared instanceof OriginalOwnerReceipt) || !prepared.read(actor, executorId, purpose)) return null
  if (!('$transaction' in db)) {
    await db.$queryRaw(Prisma.sql`SELECT e.id FROM executors e
      JOIN organizations o ON o.id = e.organization_id JOIN users u ON u.id = e.pairing_owner_user_id
      JOIN teams t ON t.id = ${actor.tenant.teamId}::uuid JOIN projects p ON p.id = t.project_id
      WHERE e.id = ${executorId}::uuid FOR SHARE OF e, o, u, t, p`)
    const identity = actor.actionContext.uoaIdentity
    if (identity?.assuranceCredentialId) await db.$queryRaw(Prisma.sql`SELECT id FROM uoa_assurance_credentials
      WHERE id = ${identity.assuranceCredentialId}::uuid FOR SHARE`)
  }
  const original = await loadOriginalOwner(db, actor, executorId, purpose)
  return original ? prepared.read(actor, executorId, purpose, original.source) : null
}

export const executorPrivateOwnerReceiptMatches = (
  prepared: PreparedExecutorPrivateSessionOwner | null | undefined, actor: AuthorizedActionContext | undefined,
  executorId: string, userId: string,
): boolean => prepared instanceof OriginalOwnerReceipt && Boolean(actor && humanId(actor) === userId
  && prepared.read(actor, executorId, 'control'))

export const executorPrivateSessionOwnerScope = async (db: Client, actor: AuthorizedActionContext, executorId: string,
  purpose: ExecutorPrivateOwnerPurpose = 'control') => consumeExecutorPrivateSessionOwner(db, actor, executorId,
  await prepareExecutorPrivateSessionOwner(db, actor, executorId, purpose), purpose)

/** Pairing or explicit future-session enrollment; this never associates retained history. */
export const establishExecutorPrivateSessionOwner = async (
  tx: Prisma.TransactionClient, actor: AuthorizedActionContext, executorId: string,
): Promise<void> => {
  if (!actor.actionContext.uoaIdentity) return
  await lockExecutorAssignmentAuthority(tx, actor)
  const identity = actor.actionContext.uoaIdentity
  if (actor.actor.actorType !== 'user' || !identity.assuranceCredentialId || identity.tokenVersion === null
    || !actor.tenant.teamId) throw new Error('EXECUTOR_ORIGINAL_OWNER_CUSTODY_UNAVAILABLE')
  const executor = await tx.executor.findUniqueOrThrow({ where: { id: executorId } })
  if (executor.scopeKind !== 'private' || executor.pairingOwnerUserId !== actor.actor.actorId
    || executor.organizationId !== actor.tenant.organizationId
    || (executor.pairingTeamId !== actor.tenant.teamId && executor.pairingTeamId !== identity.teamId)) {
    throw new Error('EXECUTOR_ORIGINAL_OWNER_SCOPE_CHANGED')
  }
  const proof = await tx.uoaAssuranceCredential.findUniqueOrThrow({ where: { id: identity.assuranceCredentialId },
    select: { id: true, subject: true, organizationId: true, teamId: true, tokenVersion: true,
      familyId: true, connectionId: true, clientDomain: true, assuranceId: true, expiresAt: true, revokedAt: true } })
  if (proof.revokedAt || proof.expiresAt.getTime() <= Date.now() || proof.subject !== identity.subject
    || proof.organizationId !== identity.organizationId || proof.teamId !== identity.teamId
    || proof.tokenVersion !== identity.tokenVersion) throw new Error('EXECUTOR_ORIGINAL_OWNER_CUSTODY_UNAVAILABLE')
  await tx.executorPrivateSessionOwner.create({ data: { executorId, ownerUserId: actor.actor.actorId,
    ownerUoaSubject: identity.subject, organizationId: actor.tenant.organizationId,
    externalOrgId: identity.organizationId,
    teamId: actor.tenant.teamId, externalTeamId: identity.teamId,
    originalAssuranceCredentialId: proof.id, originalCustodyDigest: executorOriginalCustodyDigest(proof) } })
}
