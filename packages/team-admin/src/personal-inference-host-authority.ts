import type { UoaRosterDeps } from './uoa-org-request.js'
import type { PrismaClient, Prisma } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { samePersonalInferenceCustodian, ExecutorInferenceSourceSchema, sameExecutorInferenceSource,
  type ExecutorInferenceSource, type PersonalInferencePrincipal } from '@nessie/schemas'
import { resolveExecutorPersonalPrincipal } from './executor-personal-principal.js'

/** Revalidate current delegated host custody through fresh identity/team authority. */
export const resolvePersonalInferenceHostPrincipal = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    hostId: string; organizationId: string; teamId: string; ownerUserId: string; config: NessieConfig
    expectedAuthority?: {
      executorId: string; delegationId: string; publicKey: string; publicKeyFingerprint: string
      parentConnectionEpoch: string
    }
  },
  deps: UoaRosterDeps = {},
): Promise<PersonalInferencePrincipal> => {
  if (input.config.mode !== 'local' && !input.config.api.publicUrl) throw new Error('CHATGPT_ORIGIN_INVALID')
  const host = await prisma.localInferenceHost.findFirst({ where: {
    id: input.hostId, organizationId: input.organizationId, custodianUserId: input.ownerUserId,
    role: 'chatgpt', transport: 'executor', personalTeamId: input.teamId, revokedAt: null,
  }, select: { executorId: true, publicKey: true, publicKeyFingerprint: true,
    personalProfileId: true, personalDelegation: true } })
  const delegation = host?.personalDelegation
  if (!host?.executorId || !delegation || delegation.revokedAt || delegation.receiptOnlyAt
    || delegation.expiresAt <= new Date() || delegation.profileId !== host.personalProfileId
    || delegation.publicKeyFingerprint !== host.publicKeyFingerprint) throw new Error('CHATGPT_HOST_UNAVAILABLE')
  // A fresh read must not silently replace the signed envelope's custody epoch
  // or key with a newer reattestation that happens to name the same person.
  const expected = input.expectedAuthority
  if (expected && (host.executorId !== expected.executorId || delegation.executorId !== expected.executorId
    || delegation.id !== expected.delegationId
    || delegation.parentConnectionEpoch.toString() !== expected.parentConnectionEpoch
    || host.publicKey !== expected.publicKey || delegation.publicKey !== expected.publicKey
    || host.publicKeyFingerprint !== expected.publicKeyFingerprint
    || delegation.publicKeyFingerprint !== expected.publicKeyFingerprint)) throw new Error('CHATGPT_AUTHORITY_CHANGED')
  const principal = await resolveExecutorPersonalPrincipal(prisma, {
    config: input.config, executorId: host.executorId,
    connectionEpoch: delegation.parentConnectionEpoch.toString(), serverOrigin: delegation.serverOrigin,
    capturedIdentity: { value: delegation.uoaIdentity },
  }, deps)
  if (!samePersonalInferenceCustodian(principal, delegation)
    || principal.organizationId !== delegation.organizationId || principal.teamId !== delegation.teamId
    || principal.organizationId !== input.organizationId || principal.teamId !== input.teamId
    || principal.ownerUserId !== input.ownerUserId) throw new Error('CHATGPT_AUTHORITY_CHANGED')
  if (input.config.api.publicUrl && new URL(input.config.api.publicUrl).origin !== principal.serverOrigin) {
    throw new Error('CHATGPT_ORIGIN_INVALID')
  }
  return principal
}


/** A fresh inventory cannot revive a source withdrawn by current resource publication. */
export const personalInferenceHostSourceIsCurrent = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: { hostId: string; organizationId: string; ownerUserId: string; source: ExecutorInferenceSource },
): Promise<boolean> => {
  if (input.source.kind !== 'chatgpt') return false
  const host = await prisma.localInferenceHost.findFirst({ where: { id: input.hostId,
    organizationId: input.organizationId, custodianUserId: input.ownerUserId,
    role: 'chatgpt', personalProfileId: input.source.profileId, revokedAt: null,
  }, select: { inferenceResourceId: true } })
  const resource = host?.inferenceResourceId ? await prisma.localInferenceResource.findFirst({ where: {
    id: host.inferenceResourceId, organizationId: input.organizationId, custodianUserId: input.ownerUserId,
  }, select: { inferenceSource: true } }) : null
  const source = ExecutorInferenceSourceSchema.safeParse(resource?.inferenceSource)
  return source.success && sameExecutorInferenceSource(input.source, source.data)
}
