import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { prepareExecutorPersonalPrincipal, consumeExecutorPersonalPrincipal,
  type PreparedExecutorPersonalPrincipal, type PersonalInferenceAuthorityDeps } from '@nessie/team-admin'
import { UoaSessionIdentitySchema } from '@nessie/schemas'
import { canonicalExecutorJson, canonicalExecutorPayload, ExecutorChatgptDelegationChallengeSchema,
  ExecutorChatgptContextSchema, type ExecutorChatgptDelegationChallenge } from '@nessie/schemas'
import { personalCompanionKeyFingerprint } from './executor-personal-key.js'
import { PERSONAL_CHALLENGE_LIFETIME_MS, PERSONAL_CONTEXT_LIFETIME_MS } from './executor-personal-lifetimes.js'
import { assertExecutorPersonalOrigin } from './executor-personal-origin.js'

type Database = PrismaClient | Prisma.TransactionClient
const fail = (code: string): never => { throw new Error(code) }
const digest = (value: unknown): string => createHash('sha256').update(canonicalExecutorJson(value)).digest('hex')

/** Permanent work revocation preserves the original key only for historical receipts. */
export const disconnectExecutorPersonalProfile = async (tx: Database, config: NessieConfig, input: {
  executorId: string; connectionEpoch: string; profileId: string; serverOrigin: string; expectedServerOrigin: string
  organizationId: string; teamId: string
}): Promise<{ disconnected: true }> => {
  assertExecutorPersonalOrigin(config, input.serverOrigin, input.expectedServerOrigin)
  const delegation = await tx.executorPersonalInferenceDelegation.findUnique({ where: {
    executorId_profileId: { executorId: input.executorId, profileId: input.profileId },
  } })
  // The signed paired owner can revoke even after membership loss. It cannot
  // create a delegation, choose another namespace, or resurrect the old key.
  if (delegation && (delegation.organizationId !== input.organizationId || delegation.teamId !== input.teamId
    || delegation.serverOrigin !== input.serverOrigin)) return fail('CHATGPT_PROFILE_SCOPE_MISMATCH')
  if (delegation) {
    const at = delegation.revokedAt ?? new Date()
    await tx.executorPersonalInferenceDelegation.update({ where: { id: delegation.id }, data: {
      revokedAt: at, receiptOnlyAt: delegation.receiptOnlyAt ?? at,
    } })
    await tx.localInferenceHost.updateMany({ where: {
      executorId: input.executorId, personalProfileId: input.profileId,
      organizationId: input.organizationId, personalTeamId: input.teamId,
      personalDelegationId: delegation.id, role: 'chatgpt', revokedAt: null,
    }, data: { revokedAt: at, lastSeenAt: null } })
  }
  return { disconnected: true }
}

export const issueExecutorPersonalChallenge = async (
  tx: Database, config: NessieConfig, input: { executorId: string; connectionEpoch: string; profileId: string
    publicKey: string; serverOrigin: string; expectedServerOrigin: string },
  deps: { prepared: PreparedExecutorPersonalPrincipal },
): Promise<ExecutorChatgptDelegationChallenge> => {
  assertExecutorPersonalOrigin(config, input.serverOrigin, input.expectedServerOrigin)
  const executor = await tx.executor.findUnique({ where: { id: input.executorId },
    select: { pairingUoaIdentity: true } })
  const capturedIdentity = executor?.pairingUoaIdentity ?? null
  const principal = await consumeExecutorPersonalPrincipal(tx,
    { ...input, config, capturedIdentity: { value: capturedIdentity } }, deps.prepared)
  const keyFingerprint = personalCompanionKeyFingerprint(input.publicKey)
  const expiresAt = new Date(Date.now() + PERSONAL_CHALLENGE_LIFETIME_MS)
  const challengeId = randomUUID()
  const authority = { challengeId, nonce: randomBytes(32).toString('base64url'), executorId: input.executorId,
    profileId: input.profileId, connectionEpoch: input.connectionEpoch, role: 'chatgpt' as const,
    publicKeyFingerprint: keyFingerprint, principal, deployment: config.mode, expiresAt: expiresAt.toISOString() }
  const authorityDigest = digest(authority)
  await tx.ephemeralAuthToken.create({
    data: {
      kind: 'executor_personal_inference_challenge',
      lookupKey: challengeId,
      subjectId: input.executorId,
      payload: {
        executorId: input.executorId,
        profileId: input.profileId,
        publicKey: input.publicKey,
        publicKeyFingerprint: keyFingerprint,
        parentConnectionEpoch: String(BigInt(input.connectionEpoch)),
        authorityDigest,
        authority,
        nonce: authority.nonce,
        ...(capturedIdentity ? { uoaIdentity: capturedIdentity } : { uoaIdentity: null }),
      } as Prisma.InputJsonValue,
      expiresAt,
    },
  })
  return ExecutorChatgptDelegationChallengeSchema.parse({ ...authority, digest: authorityDigest })
}

/** Called inside signed daemon authorization's transaction; neither signer may choose the authority digest. */
export const consumeExecutorPersonalChallenge = async (
  tx: Database, config: NessieConfig, input: { executorId: string; connectionEpoch: string; challengeId: string
    digest: string; companionSignature: string; nonce: string; expectedServerOrigin: string },
  deps: { prepared: PreparedExecutorPersonalPrincipal },
) => {
  const row = await tx.ephemeralAuthToken.findUnique({
    where: {
      kind_lookupKey: {
        kind: 'executor_personal_inference_challenge',
        lookupKey: input.challengeId,
      },
    },
  })
  const rawPayload = (row?.payload ?? null) as {
    executorId?: string
    profileId?: string
    publicKey?: string
    publicKeyFingerprint?: string
    parentConnectionEpoch?: string
    authorityDigest?: string
    authority?: unknown
    uoaIdentity?: Prisma.JsonValue | null
    nonce?: string
  } | null
  const challenge = row && rawPayload?.executorId && rawPayload.profileId && rawPayload.publicKey
    && rawPayload.publicKeyFingerprint && rawPayload.parentConnectionEpoch !== undefined && rawPayload.authorityDigest
    ? {
        id: row.lookupKey,
        executorId: rawPayload.executorId,
        profileId: rawPayload.profileId,
        publicKey: rawPayload.publicKey,
        publicKeyFingerprint: rawPayload.publicKeyFingerprint,
        parentConnectionEpoch: BigInt(rawPayload.parentConnectionEpoch),
        authorityDigest: rawPayload.authorityDigest,
        authority: rawPayload.authority,
        uoaIdentity: rawPayload.uoaIdentity ?? null,
        consumedAt: row.consumedAt,
        expiresAt: row.expiresAt,
      }
    : null
  if (!challenge || challenge.executorId !== input.executorId || challenge.consumedAt
    || challenge.expiresAt <= new Date() || challenge.parentConnectionEpoch.toString() !== input.connectionEpoch
    || challenge.authorityDigest !== input.digest || digest(challenge.authority) !== input.digest) {
    return fail('CHATGPT_CHALLENGE_UNAVAILABLE')
  }
  const authority = ExecutorChatgptDelegationChallengeSchema.parse({
    ...(challenge.authority as Record<string, unknown>), digest: challenge.authorityDigest,
  })
  assertExecutorPersonalOrigin(config, authority.principal.serverOrigin, input.expectedServerOrigin)
  if (personalCompanionKeyFingerprint(challenge.publicKey) !== authority.publicKeyFingerprint) {
    return fail('CHATGPT_KEY_INVALID')
  }
  const principal = await consumeExecutorPersonalPrincipal(tx, {
    executorId: input.executorId, connectionEpoch: input.connectionEpoch,
    serverOrigin: authority.principal.serverOrigin, config, capturedIdentity: { value: challenge.uoaIdentity },
  }, deps.prepared)
  if (canonicalExecutorJson(principal) !== canonicalExecutorJson(authority.principal)) {
    return fail('CHATGPT_OWNER_CHANGED')
  }
  const verified = verify(null, Buffer.from(canonicalExecutorPayload('nessie.executor.personal-host.prove.v1', {
    challengeId: input.challengeId, digest: input.digest,
  })), createPublicKey({ format: 'der', type: 'spki', key: Buffer.from(challenge.publicKey, 'base64url') }),
  Buffer.from(input.companionSignature, 'base64url'))
  if (!verified) return fail('CHATGPT_KEY_PROOF_INVALID')
  const consumed = await tx.ephemeralAuthToken.updateMany({ where: {
    lookupKey: challenge.id, kind: 'executor_personal_inference_challenge', consumedAt: null, expiresAt: { gt: new Date() },
  }, data: { consumedAt: new Date() } })
  if (consumed.count !== 1) return fail('CHATGPT_CHALLENGE_UNAVAILABLE')
  const prior = await tx.executorPersonalInferenceDelegation.findUnique({ where: {
    executorId_profileId: { executorId: input.executorId, profileId: challenge.profileId },
  } })
  if (prior && (prior.revokedAt !== null || prior.publicKeyFingerprint !== challenge.publicKeyFingerprint
    || prior.ownerSubject !== principal.ownerSubject || prior.identityIssuer !== principal.identityIssuer
    || prior.ownerUserId !== principal.ownerUserId || prior.teamId !== principal.teamId
    || prior.serverOrigin !== principal.serverOrigin || prior.organizationId !== principal.organizationId
    || canonicalExecutorJson(prior.uoaIdentity) !== canonicalExecutorJson(challenge.uoaIdentity))) {
    return fail('CHATGPT_DELEGATION_REPLACEMENT_REFUSED')
  }
  const source = UoaSessionIdentitySchema.safeParse(challenge.uoaIdentity)
  const proof = source.success && source.data.assuranceCredentialId
    ? await tx.uoaAssuranceCredential.findUnique({ where: { id: source.data.assuranceCredentialId } }) : null
  if (source.success && (!proof || proof.revokedAt || proof.expiresAt.getTime() <= Date.now())) {
    return fail('CHATGPT_OWNER_UNAVAILABLE')
  }
  const expiresAt = new Date(Math.min(Date.now() + PERSONAL_CONTEXT_LIFETIME_MS,
    proof?.expiresAt.getTime() ?? Infinity))
  const delegated = await tx.executorPersonalInferenceDelegation.upsert({ where: {
    executorId_profileId: { executorId: input.executorId, profileId: challenge.profileId },
  }, create: { executorId: input.executorId, profileId: challenge.profileId, teamId: principal.teamId,
    organizationId: principal.organizationId, ownerUserId: principal.ownerUserId, ownerSubject: principal.ownerSubject,
    identityIssuer: principal.identityIssuer, serverOrigin: principal.serverOrigin,
    publicKey: challenge.publicKey, publicKeyFingerprint: challenge.publicKeyFingerprint,
    parentConnectionEpoch: challenge.parentConnectionEpoch, expiresAt,
    ...(challenge.uoaIdentity ? { uoaIdentity: challenge.uoaIdentity } : {}),
  }, update: { parentConnectionEpoch: challenge.parentConnectionEpoch, expiresAt,
    revokedAt: null, receiptOnlyAt: null } })
  const host = await tx.localInferenceHost.upsert({ where: { executorId_role_personalProfileId: {
    executorId: input.executorId, role: 'chatgpt', personalProfileId: challenge.profileId,
  } }, create: { executorId: input.executorId, role: 'chatgpt', transport: 'executor',
    organizationId: principal.organizationId, custodianUserId: principal.ownerUserId,
    personalProfileId: challenge.profileId, personalTeamId: principal.teamId, personalDelegationId: delegated.id,
    publicKey: challenge.publicKey, publicKeyFingerprint: challenge.publicKeyFingerprint,
    displayLabel: 'ChatGPT',
  }, update: {} })
  if (host.revokedAt) return fail('CHATGPT_HOST_REVOKED')
  return ExecutorChatgptContextSchema.parse({ protocolVersion: 1, nonce: input.nonce, executorId: input.executorId,
    hostId: host.id, hostConnectionEpoch: String(host.connectionEpoch), delegationId: delegated.id,
    profileId: challenge.profileId, role: 'chatgpt',
    publicKeyFingerprint: challenge.publicKeyFingerprint, connectionEpoch: input.connectionEpoch, principal,
    deployment: config.mode, observedAt: new Date().toISOString(), expiresAt: expiresAt.toISOString() })
}

/** Original pairing or challenge source is prepared before signed daemon mutation locks. */
export const prepareExecutorPersonalChallengeAuthority = async (prisma: PrismaClient, config: NessieConfig,
  input: { executorId: string; connectionEpoch: string; serverOrigin?: string; challengeId?: string },
  deps: PersonalInferenceAuthorityDeps = {}) => {
  if (input.challengeId) {
    const row = await prisma.ephemeralAuthToken.findUnique({
      where: {
        kind_lookupKey: {
          kind: 'executor_personal_inference_challenge',
          lookupKey: input.challengeId,
        },
      },
    })
    const payload = (row?.payload ?? null) as {
      executorId?: string
      parentConnectionEpoch?: string
      authorityDigest?: string
      authority?: unknown
      uoaIdentity?: Prisma.JsonValue | null
    } | null
    if (!row || !payload || payload.executorId !== input.executorId || row.consumedAt
      || row.expiresAt <= new Date() || payload.parentConnectionEpoch !== input.connectionEpoch
      || !payload.authorityDigest) {
      throw new Error('CHATGPT_CHALLENGE_UNAVAILABLE')
    }
    const authority = ExecutorChatgptDelegationChallengeSchema.parse({
      ...(payload.authority as Record<string, unknown>), digest: payload.authorityDigest })
    return prepareExecutorPersonalPrincipal(prisma, { executorId: input.executorId,
      connectionEpoch: input.connectionEpoch,
      serverOrigin: authority.principal.serverOrigin, config,
        capturedIdentity: { value: payload.uoaIdentity ?? null } }, deps)
  }
  const executor = await prisma.executor.findUnique({ where: { id: input.executorId },
    select: { pairingUoaIdentity: true } })
  if (!executor || !input.serverOrigin) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
  return prepareExecutorPersonalPrincipal(prisma, { ...input, serverOrigin: input.serverOrigin, config,
    capturedIdentity: { value: executor.pairingUoaIdentity } }, deps)
}
