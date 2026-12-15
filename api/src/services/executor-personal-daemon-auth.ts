import { PersonalInferenceAuthorityUnavailableError, personalInferenceAuthorityIsUnavailable } from '@nessie/team-admin'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { canonicalExecutorJson, type PersonalInferencePrincipal } from '@nessie/schemas'
import { assertExecutorPersonalOrigin } from './executor-personal-origin.js'
import { preparePersonalInferenceHostPrincipal, consumePersonalInferenceHostPrincipal,
  type PreparedPersonalInferenceHost, type PersonalInferenceHostInput, type PersonalInferenceAuthorityDeps } from '@nessie/team-admin'
import { personalCompanionKeyFingerprint } from './executor-personal-key.js'

export type ExecutorPersonalHost = {
  connectionEpoch: number
  id: string
  executorId: string | null
  organizationId: string
  custodianUserId: string
  publicKey: string | null
  publicKeyFingerprint: string | null
  personalDelegationId: string | null
  personalProfileId: string | null
  personalTeamId: string | null
  role: string
  transport: string
}

export type ExecutorPersonalDaemonAuthority = {
  prepared: PreparedPersonalInferenceHost
  source: PersonalInferenceHostInput
  kind: 'personal_live'
  delegationId: string
  parentConnectionEpoch: string
  publicKeyFingerprint: string
  principal: PersonalInferencePrincipal
  config: NessieConfig
}

/** Live work requires independent UOA authority and the exact renewed parent epoch. */
export const authorizeExecutorPersonalDaemon = async (
  prisma: PrismaClient, host: ExecutorPersonalHost, input: { executorConnectionEpoch?: string },
    config: NessieConfig, deps: PersonalInferenceAuthorityDeps = {},
): Promise<ExecutorPersonalDaemonAuthority | null> => {
  if (!['local', 'selfHosted', 'hosted'].includes(config.mode) || host.role !== 'chatgpt' || host.transport !== 'executor'
    || !host.executorId || !host.publicKey || !host.publicKeyFingerprint || !host.personalDelegationId
    || !host.personalProfileId || !host.personalTeamId || !input.executorConnectionEpoch) return null
  const delegation = await prisma.executorPersonalInferenceDelegation.findFirst({ where: {
    id: host.personalDelegationId, executorId: host.executorId, profileId: host.personalProfileId,
    organizationId: host.organizationId, ownerUserId: host.custodianUserId, teamId: host.personalTeamId,
    publicKey: host.publicKey, publicKeyFingerprint: host.publicKeyFingerprint,
    parentConnectionEpoch: BigInt(input.executorConnectionEpoch), revokedAt: null, receiptOnlyAt: null,
    expiresAt: { gt: new Date() },
  } })
  if (!delegation) return null
  try {
    assertExecutorPersonalOrigin(config, delegation.serverOrigin, delegation.serverOrigin)
    if (personalCompanionKeyFingerprint(host.publicKey) !== host.publicKeyFingerprint) return null
    const source: PersonalInferenceHostInput = {
      hostId: host.id, organizationId: host.organizationId,
      ownerUserId: host.custodianUserId, teamId: host.personalTeamId, config,
      expectedAuthority: { executorId: host.executorId, delegationId: host.personalDelegationId,
        publicKey: host.publicKey, publicKeyFingerprint: host.publicKeyFingerprint,
        parentConnectionEpoch: input.executorConnectionEpoch, hostConnectionEpoch: host.connectionEpoch },
    }
    const prepared = await preparePersonalInferenceHostPrincipal(prisma, source, deps)
    const principal = await consumePersonalInferenceHostPrincipal(prisma, source, prepared)
    const retained: PersonalInferencePrincipal = {
      serverOrigin: delegation.serverOrigin, identityIssuer: delegation.identityIssuer,
      organizationId: delegation.organizationId, teamId: delegation.teamId,
      ownerUserId: delegation.ownerUserId, ownerSubject: delegation.ownerSubject,
    }
    if (canonicalExecutorJson(principal) !== canonicalExecutorJson(retained)) return null
    return { prepared, source, kind: 'personal_live', delegationId: delegation.id,
      parentConnectionEpoch: input.executorConnectionEpoch, publicKeyFingerprint: delegation.publicKeyFingerprint,
      principal, config }
  } catch (error) {
    if (personalInferenceAuthorityIsUnavailable(error)) throw new PersonalInferenceAuthorityUnavailableError()
    return null
  }
}

/** Rechecks parent/profile/UOA loss inside the mutation's own transaction. */
export const executorPersonalDaemonStillAuthorized = async (
  tx: Prisma.TransactionClient, host: ExecutorPersonalHost, authority: ExecutorPersonalDaemonAuthority,
): Promise<boolean> => {
  const current = await tx.localInferenceHost.findFirst({ where: {
    id: host.id, revokedAt: null, personalDelegationId: authority.delegationId,
    publicKeyFingerprint: authority.publicKeyFingerprint, role: 'chatgpt',
  } })
  if (!current) return false
  try {
    const principal = await consumePersonalInferenceHostPrincipal(tx, authority.source, authority.prepared)
    return canonicalExecutorJson(principal) === canonicalExecutorJson(authority.principal)
  } catch (error) {
    if (personalInferenceAuthorityIsUnavailable(error)) throw new PersonalInferenceAuthorityUnavailableError()
    return false
  }
}
