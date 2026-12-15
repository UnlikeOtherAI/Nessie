import type { PrismaClient } from '@prisma/client'
import { UoaRevocationEventSchema } from '@nessie/schemas'
import { validateUoaAssurance, type UoaAssuranceDecision } from './uoa-assurance-validation.js'
import type { UoaDelegatedIdentitySettings } from './uoa-delegated-identity.js'
import { revokeCapturedUoaCredentials } from './uoa-revocation-credentials.js'
import { uoaRevocationProofScope } from './uoa-revocation-receipts.js'

/** A delayed event is a hint to revalidate, never permission to kill newer valid proof. */
export const recheckUoaRevocationReceipt = async (
  prisma: PrismaClient, settings: UoaDelegatedIdentitySettings, eventId: string,
  validate: typeof validateUoaAssurance = validateUoaAssurance,
): Promise<'pending' | 'applied' | 'unavailable'> => {
  const key = { clientDomain_eventId: { clientDomain: settings.sourceDomain, eventId } }
  const receipt = await prisma.uoaRevocationReceipt.findUniqueOrThrow({ where: key })
  if (receipt.appliedAt) return 'applied'
  const event = UoaRevocationEventSchema.parse(receipt.event)
  if (event.client_domain !== settings.sourceDomain) throw new Error('UOA_REVOCATION_AUDIENCE_INVALID')
  const proofs = await prisma.uoaAssuranceCredential.findMany({
    where: { ...uoaRevocationProofScope(event), revokedAt: null, kind: 'session',
      ...(receipt.cursor ? { id: { gt: receipt.cursor } } : {}) },
    orderBy: { id: 'asc' }, take: 20,
  })
  const denied: string[] = []
  for (const proof of proofs) {
    const decision: UoaAssuranceDecision = proof.expiresAt.getTime() <= Date.now()
      ? { status: 'denied', interactionRequired: true }
      : await validate(settings, { subject: proof.subject, organizationId: proof.organizationId,
        teamId: proof.teamId, tokenVersion: proof.tokenVersion, assuranceCredentialId: proof.id })
    if (decision.status === 'unavailable') return 'unavailable'
    if (decision.status === 'denied') denied.push(proof.id)
  }
  const complete = proofs.length < 20
  await prisma.$transaction(async (tx) => {
    // A process lease owns the walk. This guard also refuses stale concurrent batches.
    const changed = await tx.uoaRevocationReceipt.updateMany({
      where: { clientDomain: settings.sourceDomain, eventId, cursor: receipt.cursor, appliedAt: null },
      data: { ...(proofs.length ? { cursor: proofs.at(-1)!.id } : {}),
        ...(complete ? { appliedAt: new Date() } : {}) },
    })
    if (!changed.count) return
    await revokeCapturedUoaCredentials(tx, denied, new Date())
  })
  return complete ? 'applied' : 'pending'
}
