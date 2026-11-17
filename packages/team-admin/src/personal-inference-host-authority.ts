import type { PrismaClient, Prisma, LocalInferenceHost, ExecutorPersonalInferenceDelegation } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { samePersonalInferenceCustodian, ExecutorInferenceSourceSchema, sameExecutorInferenceSource,
  type ExecutorInferenceSource, type PersonalInferencePrincipal } from '@nessie/schemas'
import { prepareExecutorPersonalPrincipal, consumeExecutorPersonalPrincipal,
  type PreparedExecutorPersonalPrincipal, type PersonalInferenceAuthorityDeps } from './executor-personal-principal.js'
import { canonicalExecutorJson } from '@nessie/schemas'

export type PersonalInferenceHostInput = {
    hostId: string; organizationId: string; teamId: string; ownerUserId: string; config: NessieConfig
    expectedAuthority?: {
      executorId: string; delegationId: string; publicKey: string; publicKeyFingerprint: string
      parentConnectionEpoch: string; hostConnectionEpoch?: number
    }
  }
type Database = PrismaClient | Prisma.TransactionClient

const loadPersonalInferenceHost = async (prisma: Database, input: PersonalInferenceHostInput) => {
  if (input.config.mode !== 'local' && !input.config.api.publicUrl) throw new Error('CHATGPT_ORIGIN_INVALID')
  const host = await prisma.localInferenceHost.findFirst({ where: {
    id: input.hostId, organizationId: input.organizationId, custodianUserId: input.ownerUserId,
    role: 'chatgpt', transport: 'executor', personalTeamId: input.teamId, revokedAt: null,
  }, select: { connectionEpoch: true, executorId: true, publicKey: true, publicKeyFingerprint: true,
    personalProfileId: true, personalDelegation: true } })
  return projectPersonalInferenceHostFacts(input, host)
}

type HostFacts = Pick<LocalInferenceHost, 'connectionEpoch' | 'executorId' | 'publicKey' | 'publicKeyFingerprint'
  | 'personalProfileId'> & { personalDelegation: ExecutorPersonalInferenceDelegation | null }

/** Shared structural validation for a locked mutation read and an immutable read-only page snapshot. */
export const projectPersonalInferenceHostFacts = (input: PersonalInferenceHostInput, host: HostFacts | null) => {
  if (input.config.mode !== 'local' && !input.config.api.publicUrl) throw new Error('CHATGPT_ORIGIN_INVALID')
  const delegation = host?.personalDelegation
  if (!host?.executorId || !delegation || delegation.revokedAt || delegation.receiptOnlyAt
    || delegation.expiresAt <= new Date() || delegation.profileId !== host.personalProfileId
    || delegation.executorId !== host.executorId || !host.publicKey || delegation.publicKey !== host.publicKey
    || delegation.publicKeyFingerprint !== host.publicKeyFingerprint) throw new Error('CHATGPT_HOST_UNAVAILABLE')
  // A fresh read must not silently replace the signed envelope's custody epoch
  // or key with a newer reattestation that happens to name the same person.
  const expected = input.expectedAuthority
  if (expected && ((expected.hostConnectionEpoch !== undefined && host.connectionEpoch !== expected.hostConnectionEpoch)
    || host.executorId !== expected.executorId || delegation.executorId !== expected.executorId
    || delegation.id !== expected.delegationId
    || delegation.parentConnectionEpoch.toString() !== expected.parentConnectionEpoch
    || host.publicKey !== expected.publicKey || delegation.publicKey !== expected.publicKey
    || host.publicKeyFingerprint !== expected.publicKeyFingerprint
    || delegation.publicKeyFingerprint !== expected.publicKeyFingerprint)) throw new Error('CHATGPT_AUTHORITY_CHANGED')
  return { host, delegation, principalInput: { config: input.config, executorId: host.executorId,
    connectionEpoch: delegation.parentConnectionEpoch.toString(), serverOrigin: delegation.serverOrigin,
    capturedIdentity: { value: delegation.uoaIdentity } }, binding: canonicalExecutorJson({
      hostId: input.hostId, hostEpoch: host.connectionEpoch, executorId: host.executorId, delegationId: delegation.id,
      key: host.publicKey, fingerprint: host.publicKeyFingerprint, profileId: host.personalProfileId,
      epoch: delegation.parentConnectionEpoch.toString(), identity: delegation.uoaIdentity,
    }) }
}

export const checkPersonalInferenceHostPrincipal = (input: PersonalInferenceHostInput,
  delegation: { organizationId: string; teamId: string;
  ownerUserId: string; ownerSubject: string; identityIssuer: string; serverOrigin: string },
    principal: PersonalInferencePrincipal) => {
  if (!samePersonalInferenceCustodian(principal, delegation)
    || principal.organizationId !== delegation.organizationId || principal.teamId !== delegation.teamId
    || principal.organizationId !== input.organizationId || principal.teamId !== input.teamId
    || principal.ownerUserId !== input.ownerUserId) throw new Error('CHATGPT_AUTHORITY_CHANGED')
  if (input.config.api.publicUrl && new URL(input.config.api.publicUrl).origin !== principal.serverOrigin) {
    throw new Error('CHATGPT_ORIGIN_INVALID')
  }
  return principal
}

declare const hostBrand: unique symbol
export type PreparedPersonalInferenceHost = { readonly [hostBrand]: true }
const hostReceipts = new WeakMap<PreparedPersonalInferenceHost, { binding: string; executorId: string;
  principal: PreparedExecutorPersonalPrincipal }>()

export const preparePersonalInferenceHostPrincipal = async (prisma: PrismaClient, input: PersonalInferenceHostInput,
  deps: PersonalInferenceAuthorityDeps = {}): Promise<PreparedPersonalInferenceHost> => {
  const loaded = await loadPersonalInferenceHost(prisma, input)
  const principal = await prepareExecutorPersonalPrincipal(prisma, loaded.principalInput, deps)
  const value = Object.freeze(Object.create(null)) as PreparedPersonalInferenceHost
  hostReceipts.set(value, { binding: loaded.binding, executorId: loaded.host.executorId!, principal })
  return value
}

export const lockPreparedPersonalInferenceHost = async (db: Database, prepared: PreparedPersonalInferenceHost) => {
  const retained = hostReceipts.get(prepared)
  if (!retained) throw new Error('CHATGPT_AUTHORITY_PREPARATION_REQUIRED')
  await db.$queryRaw`SELECT id FROM executors WHERE id = ${retained.executorId}::uuid FOR SHARE`
}

export const consumePersonalInferenceHostPrincipal = async (db: Database, input: PersonalInferenceHostInput,
  prepared: PreparedPersonalInferenceHost): Promise<PersonalInferencePrincipal> => {
  const retained = hostReceipts.get(prepared)
  if (!retained) throw new Error('CHATGPT_AUTHORITY_PREPARATION_REQUIRED')
  await db.$queryRaw`SELECT id FROM executors WHERE id = ${retained.executorId}::uuid FOR SHARE`
  await db.$queryRaw`SELECT id FROM local_inference_hosts WHERE id = ${input.hostId}::uuid FOR SHARE`
  const loaded = await loadPersonalInferenceHost(db, input)
  await db.$queryRaw`SELECT id FROM executor_personal_inference_delegations WHERE id = ${loaded.delegation.id}::uuid FOR SHARE`
  const current = await loadPersonalInferenceHost(db, input)
  if (current.binding !== retained.binding) throw new Error('CHATGPT_AUTHORITY_CHANGED')
  const principal = await consumeExecutorPersonalPrincipal(db, current.principalInput, retained.principal)
  return checkPersonalInferenceHostPrincipal(input, current.delegation, principal)
}

export const resolvePersonalInferenceHostPrincipal = async (prisma: PrismaClient, input: PersonalInferenceHostInput,
  deps: PersonalInferenceAuthorityDeps = {}): Promise<PersonalInferencePrincipal> => {
  const prepared = await preparePersonalInferenceHostPrincipal(prisma, input, deps)
  return consumePersonalInferenceHostPrincipal(prisma, input, prepared)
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
