import { randomBytes, randomUUID } from 'node:crypto'
import type { ExecutorT3ImportGrant, ExecutorT3ImportIssuer, Prisma, PrismaClient } from '@prisma/client'
import { RetainedImportVerificationRequestSchema, RetainedImportVerificationSchema, RetainedImportWithdrawalSchema,
  type RetainedImportLiveProof } from '@nessie/schemas'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { importDigest, importRefused } from './import-authority.js'
import { verifyRetainedIssuerSignature } from './import-issuer-authority.js'
import { requireImportOperationBinding } from './import-operation-binding.js'

export async function issueRetainedImportVerification(db: PrismaClient, raw: unknown) {
  const input = RetainedImportVerificationRequestSchema.parse(raw)
  const { signature, ...payload } = input
  return authorizeExecutorDaemonControlCall(db, { ...input, signature, payload, type: 'retained_import' }, async tx => {
    const grant = await tx.executorT3ImportGrant.findUnique({ where: { id: input.grantId } })
    if (!grant || grant.executorId !== input.executorId || grant.revokedAt || grant.expiresAt.getTime() <= Date.now()
      || (input.purpose === 'consume' ? grant.consumedAt !== null : grant.consumedAt === null)
      || (input.purpose === 'recheck') !== Boolean(input.leaseId)) importRefused()
    let expiresAtMs = Math.min(Date.now() + 60_000, grant.expiresAt.getTime())
    if (input.leaseId) {
      const lease = await tx.executorT3ImportReadLease.findFirst({ where: { id: input.leaseId, grantId: grant.id,
        revokedAt: null, expiresAt: { gt: new Date() }, connectionEpoch: BigInt(input.connectionEpoch) } })
      if (!lease) importRefused()
      await requireImportOperationBinding(tx, grant, lease, input.operationBinding)
      expiresAtMs = Math.min(expiresAtMs, lease.expiresAt.getTime())
    } else if (input.operationBinding) importRefused()
    const challenge = RetainedImportVerificationSchema.parse({ verificationId: randomUUID(),
      nonce: randomBytes(32).toString('base64url'), issuedAtMs: Date.now(), expiresAtMs })
    await tx.executorT3ImportVerification.create({ data: { id: challenge.verificationId, grantId: grant.id,
      leaseId: input.leaseId, operation: input.purpose, challenge, expiresAt: new Date(expiresAtMs) } })
    return challenge
  })
}

export async function withdrawRetainedImportLocally(db: PrismaClient, raw: unknown) {
  const input = RetainedImportWithdrawalSchema.parse(raw)
  const { signature, ...payload } = input
  return authorizeExecutorDaemonControlCall(db, { ...input, signature, payload, type: 'retained_import' }, async tx => {
    const grant = await tx.executorT3ImportGrant.findUnique({ where: { id: input.grantId } })
    if (!grant || grant.executorId !== input.executorId || !grant.consumedAt) importRefused()
    const issuer = await tx.executorT3ImportIssuer.findUnique({ where: { id: grant.issuerEnrollmentId } })
    if (!issuer) importRefused()
    await consumeRetainedImportLiveProof(tx, grant, issuer, input.liveProof, 'revoke')
    await tx.executorT3ImportGrant.updateMany({ where: { id: grant.id, revokedAt: null },
      data: { revokedAt: new Date() } })
    return { grantId: grant.id, status: 'revoked' as const }
  })
}

/** A proof can be consumed once, or reconciled byte-for-byte. The immutable
 * server row selects operation/grant/lease; a native signature alone cannot
 * widen that target. Call under executor lock in the final mutation transaction.
 */
export async function consumeRetainedImportLiveProof(tx: Prisma.TransactionClient,
  grant: ExecutorT3ImportGrant, issuer: ExecutorT3ImportIssuer, proof: RetainedImportLiveProof,
  operation: 'consume' | 'recheck' | 'revoke', leaseId?: string) {
  const row = await tx.executorT3ImportVerification.findUnique({ where: { id: proof.verification.verificationId } })
  const now = Date.now()
  const { nativeSignature, ...payload } = proof
  if (!row || row.grantId !== grant.id || row.operation !== operation || (row.leaseId ?? undefined) !== leaseId
    || proof.operation !== operation || importDigest(row.challenge) !== importDigest(proof.verification)
    || row.expiresAt.getTime() <= now || proof.expiresAtMs !== row.expiresAt.getTime() || proof.expiresAtMs <= now
    || proof.observedAtMs < proof.verification.issuedAtMs || proof.observedAtMs > now
    || proof.observedAtMs < now - 60_000 || proof.issuerKeyId !== issuer.keyId
    || proof.challengeDigest !== grant.challengeDigest
    || operation !== 'consume' && (proof.issuerInstance !== grant.sourceOwnerGeneration
      || proof.receiptId !== grant.localApprovalId || proof.consumptionId !== grant.localConsumptionId)
    || !verifyRetainedIssuerSignature(issuer.publicKey, 'nessie.t3.retained-import.live.v1', payload, nativeSignature)) {
    importRefused()
  }
  const proofDigest = importDigest(proof)
  if (row.consumedAt) {
    if (row.proofDigest !== proofDigest) importRefused()
  } else {
    const used = await tx.executorT3ImportVerification.updateMany({ where: { id: row.id, consumedAt: null },
      data: { consumedAt: new Date(), proofDigest } })
    if (used.count !== 1) importRefused()
  }
  return new Date(proof.observedAtMs)
}
