import { randomBytes, randomUUID } from 'node:crypto'
import { Prisma, type ExecutorT3CredentialFamily, type PrismaClient } from '@prisma/client'
import { requireVerifiedT3Proof, t3CredentialHash, type T3VerifiedProof } from './proof.js'
import { T3EnvironmentError } from './errors.js'

export type T3CredentialDb = Prisma.TransactionClient
export const T3_FAMILY_TTL_MS = 8 * 60 * 60_000
export const T3_CREDENTIAL_TTL = { bootstrap: 60_000, access: 300_000, socket: 30_000 } as const

export const lockT3CredentialFamily = async (tx: T3CredentialDb, familyId: string, now: Date) => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM executor_t3_credential_families WHERE id = ${familyId}::uuid FOR UPDATE`)
  now = new Date(Math.max(now.getTime(), Date.now()))
  const family = await tx.executorT3CredentialFamily.findUnique({ where: { id: familyId } })
  if (!family || family.revokedAt || family.expiresAt <= now) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  }
  return family
}

export const insertT3Credential = async (
  tx: T3CredentialDb, family: ExecutorT3CredentialFamily, kind: keyof typeof T3_CREDENTIAL_TTL,
  now: Date, parentId: string | null = null, socketUse: 'rpc' | 'media' | null = null,
  admittedUntil?: Date,
) => {
  now = new Date(Math.max(now.getTime(), Date.now()))
  const token = `t3_${kind}_${randomBytes(32).toString('base64url')}`
  const parent = kind === 'socket' && parentId
    ? await tx.executorT3Credential.findUnique({ where: { id: parentId } }) : null
  const expiresAt = new Date(Math.min(family.expiresAt.getTime(), now.getTime() + T3_CREDENTIAL_TTL[kind],
    parent?.expiresAt.getTime() ?? Infinity, admittedUntil?.getTime() ?? Infinity))
  if (family.revokedAt || expiresAt <= now) throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_REVOKED')
  const credential = await tx.executorT3Credential.create({ data: {
    id: randomUUID(), familyId: family.id, parentId, kind, tokenHash: t3CredentialHash(token),
    createdAt: now, expiresAt, socketUse,
  } })
  return { token, credential }
}

export const recordT3Proof = async (
  tx: T3CredentialDb, familyId: string, proof: T3VerifiedProof | undefined, now: Date,
) => {
  if (!proof) return
  requireVerifiedT3Proof(proof, new Date(Math.max(now.getTime(), Date.now())))
  const inserted = await tx.ephemeralAuthToken.createMany({
    data: [{
      kind: 'executor_t3_proof_replay',
      lookupKey: `${proof.thumbprint}:${proof.jtiHash}`,
      subjectId: familyId,
      expiresAt: proof.expiresAt,
    }],
    skipDuplicates: true,
  })
  if (inserted.count !== 1) throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_REPLAY')
}

/** Bounded maintenance; family deletion cascades hashes and proof history after their validity has ended. */
export const pruneT3Credentials = async (prisma: PrismaClient, now = new Date()): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`DELETE FROM executor_t3_credential_families WHERE id IN (
    SELECT id FROM executor_t3_credential_families WHERE expires_at < ${new Date(now.getTime() - 86_400_000)}
    ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED)`)
  await prisma.$executeRaw(Prisma.sql`DELETE FROM ephemeral_auth_tokens WHERE id IN (
    SELECT id FROM ephemeral_auth_tokens
    WHERE kind = 'executor_t3_proof_replay' AND expires_at < ${now}
    ORDER BY expires_at LIMIT 500 FOR UPDATE SKIP LOCKED)`)
}
