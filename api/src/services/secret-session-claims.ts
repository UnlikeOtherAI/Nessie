import { randomBytes, randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { matchesActorAuthorityReference } from '@nessie/schemas'
import { z } from 'zod'
import { readSecretVaultAuthority, type SecretVaultAuthority } from './secret-vault-authority/context.js'
import { InfisicalVault } from './infisical-vault.js'
import { vaultSecretName } from './secret-vault-write.js'
import { matchesSessionSecretFingerprint, sessionSecretFingerprint } from './secret-session-fingerprint.js'

/** Metadata accepted only AFTER canonical target/command admission. Never a route body by itself. */
export const SessionSecretTargetSchema = z.object({
  executorId: z.string().uuid(), environmentId: z.string().min(1).max(1024), commandId: z.string().min(1).max(1024),
  threadId: z.string().min(1).max(1024), requestId: z.string().min(1).max(1024),
  turnItemId: z.string().min(1).max(1024),
  providerSessionId: z.string().min(1).max(1024), runtimeGeneration: z.string().min(1).max(1024),
  destination: z.enum(['reference', 'file', 'masked-field']), fieldId: z.string().min(1).max(1024),
  destinationRef: z.string().min(1).max(1024), fieldIndex: z.number().int().nonnegative().max(1024),
  answerIndex: z.number().int().nonnegative().max(1024),
}).strict()
export type SessionSecretTarget = z.infer<typeof SessionSecretTargetSchema>
export type SessionSecretClaim = {
  id: string; target: SessionSecretTarget; organizationId: string; teamId: string; actorId: string;
  subject: string | null; fingerprint: string; reference: string; vaultReference: string;
  secretId: string; name: string; state: 'pending' | 'saved' | 'conflict';
}
export class SessionSecretError extends Error {
  constructor(readonly code:
    'command_not_claimed' | 'save_conflict' | 'save_unavailable' | 'saved_record_unavailable') {
    super(code)
    this.name = 'SessionSecretError'
  }
}

type Db = PrismaClient | Prisma.TransactionClient
const columns = Prisma.raw(`id, target, organization_id AS "organizationId", team_id AS "teamId",
  actor_id AS "actorId", subject, fingerprint, reference, vault_reference AS "vaultReference",
  secret_id AS "secretId", name, state`)

export const readSessionSecretClaim = async (db: Db, id: string): Promise<SessionSecretClaim | null> =>
  (await db.$queryRaw<SessionSecretClaim[]>(Prisma.sql`
    SELECT ${columns} FROM session_secret_save_claims WHERE id = ${id}::uuid`))[0] ?? null

export const lockSessionSecretClaim = async (tx: Prisma.TransactionClient, id: string): Promise<void> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM session_secret_save_claims WHERE id = ${id}::uuid FOR UPDATE`)
}

/** A command claim is necessary but is not a substitute for the broker's current target authority. */
export const requireSessionSecretCommand = async (
  db: Db, authority: SecretVaultAuthority, target: SessionSecretTarget,
): Promise<void> => {
  const standing = await readSecretVaultAuthority(db, authority)
  const receipt = await db.executorT3CommandReceipt.findUnique({ where: { executorId_environmentId_commandId: {
    executorId: target.executorId, environmentId: target.environmentId, commandId: target.commandId,
  } }, include: { environment: { include: { executor: { select: { organizationId: true } } } } } })
  if (!receipt || receipt.environment.executor.organizationId !== standing.organizationId
    || receipt.environment.sourceConflict || receipt.state === 'rejected'
    || receipt.vaultPersistenceState === 'not_required'
    || !matchesActorAuthorityReference(receipt.actorReference, authority.actor)) {
    throw new SessionSecretError('command_not_claimed')
  }
}

/** Commit identity before external I/O. The same command/field can never select another value or destination. */
export const claimSessionSecret = async (input: {
  prisma: PrismaClient; authority: SecretVaultAuthority; target: SessionSecretTarget;
  encryption: EncryptionKeyRingInput; value: string
}): Promise<SessionSecretClaim> => {
  const target = SessionSecretTargetSchema.parse(input.target)
  if (typeof input.value !== 'string' || input.value.length === 0 || Buffer.byteLength(input.value) > 262_144) {
    throw new SessionSecretError('save_unavailable')
  }
  const standing = await readSecretVaultAuthority(input.prisma, input.authority)
  return input.prisma.$transaction(async tx => {
    await requireSessionSecretCommand(tx, input.authority, target)
    // This key is an array encoding, not delimiter concatenation of opaque IDs.
    const key = JSON.stringify([
      target.executorId, target.environmentId, target.commandId, target.fieldId, target.answerIndex,
    ])
    await tx.$queryRaw(Prisma.sql`SELECT 1 AS acquired FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
    const prior = (await tx.$queryRaw<SessionSecretClaim[]>(Prisma.sql`SELECT ${columns}
      FROM session_secret_save_claims WHERE executor_id = ${target.executorId}::uuid
      AND environment_id = ${target.environmentId} AND command_id = ${target.commandId}
      AND field_id = ${target.fieldId} AND answer_index = ${target.answerIndex}`))[0]
    if (prior) {
      if (prior.actorId !== standing.actorId || prior.subject !== standing.subject || prior.teamId !== standing.teamId
        || prior.organizationId !== standing.organizationId
        || !matchesSessionSecretFingerprint(input.encryption, target, input.value, prior.fingerprint)) {
        throw new SessionSecretError('save_conflict')
      }
      return prior
    }
    const reference = `sec_${randomBytes(16).toString('hex')}`
    const claim: SessionSecretClaim = { id: randomUUID(), target,
      organizationId: standing.organizationId, teamId: standing.teamId,
      actorId: standing.actorId, subject: standing.subject,
      fingerprint: sessionSecretFingerprint(input.encryption, target, input.value), reference, secretId: randomUUID(),
      name: `SESSION_${reference.slice(4).toUpperCase()}`, state: 'pending',
      vaultReference: new InfisicalVault().referenceFor({ name: vaultSecretName(reference), namespace: {
        organizationId: standing.organizationId, scopeType: 'personal', scopeId: standing.actorId,
      } }),
    }
    await tx.$executeRaw(Prisma.sql`INSERT INTO session_secret_save_claims
      (id, executor_id, environment_id, command_id, field_id, answer_index, target,
       organization_id, team_id, actor_id, subject, fingerprint, reference, vault_reference, secret_id, name, state)
      VALUES (${claim.id}::uuid, ${target.executorId}::uuid, ${target.environmentId}, ${target.commandId},
       ${target.fieldId}, ${target.answerIndex}, ${JSON.stringify(target)}::jsonb, ${claim.organizationId}::uuid,
       ${claim.teamId}::uuid, ${claim.actorId}::uuid, ${claim.subject}, ${claim.fingerprint}, ${claim.reference},
       ${claim.vaultReference}, ${claim.secretId}::uuid, ${claim.name}, 'pending')`)
    return claim
  })
}
