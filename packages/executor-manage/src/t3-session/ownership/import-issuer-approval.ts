import type { PrismaClient } from '@prisma/client'
import { verifyUoaHumanAction, type UoaAssuranceResolver } from '@nessie/runtime'
import { RetainedIssuerApproveSchema, RetainedIssuerProofReportSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import { authorizeExecutorDaemonControlCall } from '../../executor-daemon.js'
import { lockExecutorConnection } from '../../executor-daemon-proof.js'
import { importDigest, importRefused } from './import-authority.js'
import { requireRetainedIssuer, verifyRetainedIssuerSignature } from './import-issuer-authority.js'
import { readRetainedIssuerEnrollment } from './import-issuers.js'

export async function reportRetainedIssuerPossession(db: PrismaClient, raw: unknown) {
  const input = RetainedIssuerProofReportSchema.parse(raw)
  const { signature, ...payload } = input
  return authorizeExecutorDaemonControlCall(db, { ...input, signature, payload, type: 'retained_import' }, async tx => {
    const issuer = await tx.executorT3ImportIssuer.findUnique({ where: { id: input.proof.enrollmentId } })
    if (!issuer || issuer.executorId !== input.executorId || issuer.keyId !== input.proof.keyId
      || issuer.revokedAt || issuer.expiresAt.getTime() <= Date.now()
      || !verifyRetainedIssuerSignature(issuer.publicKey, 'nessie.t3.retained-import.issuer-enrollment.v1',
        issuer.challenge, input.proof.nativeSignature)) importRefused()
    const digest = importDigest(input.proof)
    if (issuer.localProofDigest && issuer.localProofDigest !== digest) importRefused()
    await tx.executorT3ImportIssuer.updateMany({ where: { id: issuer.id, localProofDigest: null, revokedAt: null },
      data: { localProofDigest: digest } })
    return { enrollmentId: issuer.id, status: 'pending-human' as const }
  })
}

function requireInteractiveActor(actor: AuthorizedActionContext) {
  if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId || !actor.actionContext.uoaIdentity) {
    importRefused()
  }
}

export async function startRetainedIssuerVerification(db: PrismaClient, actor: AuthorizedActionContext,
  enrollmentId: string, resolver?: UoaAssuranceResolver) {
  requireInteractiveActor(actor)
  const { issuer } = await requireRetainedIssuer(db, actor, enrollmentId, false)
  if (!issuer.localProofDigest || issuer.approvedAt) importRefused()
  return verifyUoaHumanAction(db, actor, { actionDigest: issuer.challengeDigest,
    description: 'Approve this source-bound key for prospective retained T3 import.' }, resolver)
}

/** This service performs real UOA action verification itself. There is no
 * approved=true, injected verifier or tool-call argument that can replace it.
 */
export async function approveRetainedIssuerEnrollment(db: PrismaClient, actor: AuthorizedActionContext,
  enrollmentId: string, raw: unknown, resolver?: UoaAssuranceResolver) {
  requireInteractiveActor(actor)
  const input = RetainedIssuerApproveSchema.parse(raw)
  const { issuer } = await requireRetainedIssuer(db, actor, enrollmentId, false)
  if (!issuer.localProofDigest || input.keyId !== issuer.keyId) importRefused()
  if (issuer.approvedAt) return readRetainedIssuerEnrollment(db, actor, enrollmentId)
  const proof = await verifyUoaHumanAction(db, actor, { actionDigest: issuer.challengeDigest,
    description: 'Approve this source-bound key for prospective retained T3 import.',
    verification: input.ssoVerification }, resolver)
  if (!('verified' in proof) || proof.actionDigest !== issuer.challengeDigest) importRefused()
  return db.$transaction(async tx => {
    await lockExecutorConnection(tx, issuer.executorId)
    const current = await requireRetainedIssuer(tx, actor, enrollmentId, false)
    if (current.issuer.challengeDigest !== proof.actionDigest || !current.issuer.localProofDigest) importRefused()
    // Explicit replacement closes every earlier delegation for this same
    // recipient/source, including the same key under an older enrollment.
    await tx.executorT3ImportIssuer.updateMany({ where: { executorId: issuer.executorId,
      userId: issuer.userId, teamId: issuer.teamId, physicalRootKey: issuer.physicalRootKey,
      id: { not: issuer.id }, approvedAt: { not: null }, revokedAt: null }, data: { revokedAt: new Date() } })
    await tx.executorT3ImportIssuer.updateMany({ where: { id: enrollmentId, approvedAt: null, revokedAt: null },
      data: { approvedAt: new Date() } })
    return readRetainedIssuerEnrollment(tx, actor, enrollmentId)
  })
}
