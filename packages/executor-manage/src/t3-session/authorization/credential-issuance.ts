import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { captureHumanAuthorityReference, matchesCapturedHumanAuthority } from '@nessie/runtime'
import { consumeT3EnvironmentScope, type T3EnvironmentScope } from './admission.js'
import { requireT3EnvironmentHuman } from './human.js'
import { T3EnvironmentError } from './errors.js'
import { insertT3Credential, lockT3CredentialFamily, pruneT3Credentials, recordT3Proof,
  T3_FAMILY_TTL_MS } from './credential-store.js'
import { consumeT3CredentialAuthority, type T3CredentialTarget } from './credential-authority.js'
import { verifyT3Dpop } from './proof.js'
import { t3EnvironmentEndpoint } from '../environments/public-url.js'
import { lockT3HumanAuthorityRows } from './authority-locks.js'

export type T3ConnectInput = { routeKey: string; expectedEnvironmentId: string;
  scope?: T3EnvironmentScope; access?: 'read' | 'execute'; proof?: string
  expectedDetail?: { sessionId: string; physicalRootKey: string; captureGeneration: string }
}

/** Issues connection authority only, including offline. No runtime/source/execute readiness assertion. */
export const connectT3Environment = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, publicOrigin: string, input: T3ConnectInput,
) => {
  const human = await requireT3EnvironmentHuman(prisma, actor, true)
  const scope = input.scope ?? { kind: 'environment' as const }
  const access = input.access ?? 'read'
  const endpoint = t3EnvironmentEndpoint(publicOrigin, input.routeKey)
  const proof = input.proof ? await verifyT3Dpop({ proof: input.proof, method: 'POST',
    publicUrl: new URL(`/api/v1/executors/t3/environments/${encodeURIComponent(input.routeKey)}/connect`, publicOrigin).href }) : undefined
  await pruneT3Credentials(prisma)
  return prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [human])
    const now = new Date()
    const admitted = await consumeT3EnvironmentScope(tx, human, publicOrigin, { ...input,
      scope, purpose: access === 'execute' ? 'command' : 'read' }, now)
    if (input.expectedDetail && (scope.kind !== 'thread' || !await tx.executorT3SessionSource.findFirst({
      where: { executorId: admitted.executorId, environmentId: admitted.environmentId,
        threadId: scope.threadId, ...input.expectedDetail }, select: { threadId: true },
    }))) throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_CHANGED')
    const family = await tx.executorT3CredentialFamily.create({ data: {
      id: randomUUID(), executorId: admitted.executorId, environmentId: admitted.environmentId,
      organizationId: admitted.organizationId, teamId: admitted.teamId, userId: admitted.userId,
      humanAuthority: captureHumanAuthorityReference(human), threadId: scope.kind === 'thread' ? scope.threadId : null,
      sourceBinding: admitted.sourceBinding,
      access, publicBaseUrl: endpoint.httpBaseUrl, proofKeyThumbprint: proof?.thumbprint ?? null,
      authorizationRevision: admitted.authorizationRevision, connectionEpoch: BigInt(admitted.connectionEpoch),
      createdAt: now, expiresAt: new Date(now.getTime() + T3_FAMILY_TTL_MS),
    } })
    await recordT3Proof(tx, family.id, proof, now)
    const issued = await insertT3Credential(tx, family, 'bootstrap', now, null, null, new Date(admitted.expiresAt))
    return { environmentId: family.environmentId, endpoint, credential: issued.token,
      expiresAt: issued.credential.expiresAt.toISOString(), familyId: family.id }
  })
}

/** Renewal replaces outstanding credentials atomically. Lost responses recover by another same-human renewal. */
export const renewT3EnvironmentCredential = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, target: T3CredentialTarget & {
    familyId: string; expectedEnvironmentId: string; proof?: string
  },
) => {
  const human = await requireT3EnvironmentHuman(prisma, actor, true)
  const snapshot = await prisma.executorT3CredentialFamily.findUnique({ where: { id: target.familyId } })
  if (!snapshot || !matchesCapturedHumanAuthority(snapshot.humanAuthority, human)
    || snapshot.environmentId !== target.expectedEnvironmentId) {
    throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
  }
  const proof = target.proof ? await verifyT3Dpop({ proof: target.proof, method: 'POST',
    expectedThumbprint: snapshot.proofKeyThumbprint,
    publicUrl: new URL(`/api/v1/executors/t3/environments/${encodeURIComponent(target.routeKey)}/credentials/${target.familyId}/renew`,
      target.publicOrigin).href }) : undefined
  if (snapshot.proofKeyThumbprint && !proof) throw new T3EnvironmentError('T3_ENVIRONMENT_PROOF_MISMATCH')
  return prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [human])
    const now = new Date()
    const family = await lockT3CredentialFamily(tx, snapshot.id, now)
    const admitted = await consumeT3CredentialAuthority(tx, human, family, target,
      family.access === 'execute' ? 'command' : 'read', now)
    await recordT3Proof(tx, family.id, proof, now)
    await tx.executorT3Credential.updateMany({ where: { familyId: family.id, revokedAt: null },
      data: { revokedAt: now } })
    const issued = await insertT3Credential(tx, family, 'bootstrap', now, null, null, new Date(admitted.expiresAt))
    return { environmentId: family.environmentId, endpoint: t3EnvironmentEndpoint(target.publicOrigin, target.routeKey),
      credential: issued.token, expiresAt: issued.credential.expiresAt.toISOString(), familyId: family.id }
  })
}

/** Revocation remains possible offline and after executor epoch change; current original human is still required. */
export const revokeT3EnvironmentCredential = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, target: T3CredentialTarget & { familyId: string },
): Promise<{ revoked: boolean }> => {
  const human = await requireT3EnvironmentHuman(prisma, actor, true)
  return prisma.$transaction(async tx => {
    await lockT3HumanAuthorityRows(tx, [human])
    await tx.$queryRaw`SELECT id FROM executor_t3_credential_families WHERE id = ${target.familyId}::uuid FOR UPDATE`
    const family = await tx.executorT3CredentialFamily.findUnique({ where: { id: target.familyId } })
    if (!family || !matchesCapturedHumanAuthority(family.humanAuthority, human)
      || family.publicBaseUrl !== t3EnvironmentEndpoint(target.publicOrigin, target.routeKey).httpBaseUrl) {
      throw new T3EnvironmentError('T3_ENVIRONMENT_CREDENTIAL_INVALID')
    }
    await requireT3EnvironmentHuman(tx, human)
    if (!family.revokedAt) await tx.executorT3CredentialFamily.update({ where: { id: family.id },
      data: { revokedAt: new Date() } })
    return { revoked: true }
  })
}
