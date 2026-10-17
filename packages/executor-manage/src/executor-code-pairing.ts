import { Prisma, type PrismaClient } from '@prisma/client'
import { PreparedUoaReadExpired, UoaEntitlementAuthorizationError } from '@nessie/runtime'
import {
  ExecutorPairingStartRequestSchema, ExecutorSignedDescriptorSchema,
  type ExecutorPairingStartRequest, type ExecutorPairingStartResponse,
  type ExecutorPairingPreview, type ExecutorPairingClaimRequest,
  type ExecutorPairingClaimResponse, type ExecutorPairingOptions, type UoaSessionIdentity,
} from '@nessie/schemas'
import { canonicalExecutorJson } from './executor-canonical-json.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import {
  assertPairingProof, assertPairingTimestamp, lockPairing, pairingCode, pairingCodeVerifier,
  pairingDigest, pairingRequestDigest, pairingStartPayload, pairingUnavailable, revokePairingExecutor,
  type ExecutorPairingLeaseNotice,
} from './executor-code-proof.js'
import type { ExecutorLeaseRef } from './executor-conversation-lease.js'
import { executorHasLiveTeamEntitlement, type ExecutorAuthorizationRead } from './executor-access.js'

export type PairingAudit = (tx: Prisma.TransactionClient, event: {
  action: 'executor.pairing.claimed' | 'executor.pairing.confirmed' | 'executor.pairing.rejected'
    | 'executor.pairing.replaced' | 'executor.pairing.expired' | 'executor.pairing.signed_off'
  executorId: string; organizationId: string; userId: string
}) => Promise<void>

export const startExecutorCodePairing = async (
  prisma: PrismaClient, secret: string, input: ExecutorPairingStartRequest, audit: PairingAudit, now = new Date(),
  onLeasesEnded?: ExecutorPairingLeaseNotice,
): Promise<ExecutorPairingStartResponse> => {
  const parsed = ExecutorPairingStartRequestSchema.parse(input)
  assertPairingTimestamp(parsed.timestamp, now)
  const payload = pairingStartPayload(parsed)
  assertPairingProof(parsed.machinePublicKey, 'nessie.executor.pairing.start.v1', payload, parsed.signature)
  assertPairingProof(
    parsed.machinePublicKey, 'nessie.executor.descriptor.v1', parsed.descriptor.descriptor, parsed.descriptor.signature,
  )
  const fingerprint = pairingDigest(parsed.machinePublicKey)
  const requestDigest = pairingRequestDigest(parsed)
  // A machine pairing again revokes its previous executor row, and with it the
  // leases on it; their holders hear once the new pairing has committed.
  let endedLeases: ExecutorLeaseRef[] = []
  const started = await prisma.$transaction(async (tx): Promise<ExecutorPairingStartResponse> => {
    await lockPairing(tx, parsed.requestId)
    const existing = await tx.executorPairingCode.findUnique({ where: { id: parsed.requestId } })
    if (existing) {
      // A lost mint response must be recoverable even after expiry/cancel.
      // This only returns the old receipt; it never extends or reopens it.
      if (existing.requestDigest !== requestDigest) pairingUnavailable()
      return {
        pairingId: existing.id, code: pairingCode(secret, existing.id, existing.codeNonce),
        fingerprint, expiresAt: existing.expiresAt.toISOString(), pollIntervalSeconds: 3,
      }
    }
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`executor-key:${fingerprint}`}, 0))
    `)
    const paired = await tx.executor.findUnique({ where: { machineKeyFingerprint: fingerprint }, select: { id: true } })
    if (paired) pairingUnavailable()
    const pending = await tx.executorPairingCode.findFirst({ where: {
      fingerprint, expiresAt: { gt: now }, rejectedAt: null,
    } })
    if (pending) pairingUnavailable()
    // Allocate under one fleet-wide lock, so different machine keys cannot race
    // on the same eight digits. Persist the nonce, never the plaintext code.
    await lockPairing(tx, 'code-allocation')
    let codeNonce = 0
    let code = pairingCode(secret, parsed.requestId, codeNonce)
    while (await tx.executorPairingCode.findUnique({ where: { codeVerifier: pairingCodeVerifier(secret, code) } })) {
      codeNonce += 1
      code = pairingCode(secret, parsed.requestId, codeNonce)
    }
    if (parsed.replacesExecutorId) {
      const previous = await tx.executor.findUnique({ where: { id: parsed.replacesExecutorId } })
      if (!previous?.machinePublicKey || !parsed.replacementSignature) pairingUnavailable()
      assertPairingProof(
        previous.machinePublicKey, 'nessie.executor.pairing.replace.v1', payload, parsed.replacementSignature,
      )
      endedLeases = await revokePairingExecutor(tx, previous.id)
      await audit(tx, {
        action: 'executor.pairing.replaced', executorId: previous.id,
        organizationId: previous.organizationId, userId: previous.pairingOwnerUserId,
      })
    } else if (parsed.replacementSignature) pairingUnavailable()
    const expiresAt = new Date(now.getTime() + 600_000)
    await tx.executorPairingCode.create({ data: {
      id: parsed.requestId, codeVerifier: pairingCodeVerifier(secret, code), codeNonce, requestDigest,
      machinePublicKey: parsed.machinePublicKey, fingerprint, machineName: parsed.machineName,
      descriptor: parsed.descriptor as Prisma.InputJsonValue, expiresAt,
    } })
    return {
      pairingId: parsed.requestId, code, fingerprint, expiresAt: expiresAt.toISOString(), pollIntervalSeconds: 3,
    }
  })
  if (endedLeases.length > 0) await onLeasesEnded?.(endedLeases)
  return started
}

export const previewExecutorCodePairing = async (
  prisma: PrismaClient, secret: string, code: string, now = new Date(),
): Promise<ExecutorPairingPreview> => {
  const pairing = await prisma.executorPairingCode.findUnique({
    where: { codeVerifier: pairingCodeVerifier(secret, code) },
  })
  if (!pairing || pairing.expiresAt <= now || pairing.claimedAt || pairing.rejectedAt) pairingUnavailable()
  const descriptor = ExecutorSignedDescriptorSchema.parse(pairing.descriptor).descriptor
  return {
    pairingId: pairing.id, machineName: pairing.machineName, fingerprint: pairing.fingerprint,
    expiresAt: pairing.expiresAt.toISOString(), platformFacts: {
      platform: descriptor.platform, supervisor: descriptor.supervisor, sandboxBackend: descriptor.sandboxBackend,
    },
  }
}

export type PairingClaimAuthority = {
  organizationId: string
  selectedTeamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
  authorizationRead: ExecutorAuthorizationRead
  options: ExecutorPairingOptions
  projectIds: string[]
}

/**
 * The person's claim is the whole pairing: there is no second consent on the
 * machine. In one transaction the claim creates the executor, binds the key
 * the machine minted the code with, and leaves the row `offline` until the
 * daemon's first signed connection brings it online. The caller resolved the
 * claimant's authority live, so a revoked membership never reaches this.
 * The machine learns the outcome from its next poll, which says `confirmed`.
 */
export const claimExecutorCodePairing = async (
  prisma: PrismaClient, secret: string, input: ExecutorPairingClaimRequest,
  authority: PairingClaimAuthority, audit: PairingAudit, now = new Date(),
): Promise<ExecutorPairingClaimResponse> => {
  if (authority.options.organization.id !== authority.organizationId || !authority.selectedTeamId) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'Choose a team you may access.')
  }
  if (authority.authorizationRead === undefined) {
    throw new Error('EXECUTOR_PAIRING_AUTHORIZATION_READ_REQUIRED')
  }
  if (
    input.scope.organizationId !== authority.organizationId
    || !authority.options.scopes.includes(input.scope.kind)
    || (input.scope.kind === 'project' && !authority.projectIds.includes(input.scope.projectId))
    || (input.scope.kind === 'project' && !authority.options.teams.some((team) =>
      team.id === input.teamId && team.projectIds.includes(input.scope.kind === 'project' ? input.scope.projectId : '')))
    || (input.teamId !== null && !authority.options.teams.some((team) => team.id === input.teamId))
    || (input.teamId === null && authority.options.teams.length > 0)
  ) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'Choose a team and access you may manage.')
  }
  const reference = await prisma.executorPairingCode.findUnique({
    where: { codeVerifier: pairingCodeVerifier(secret, input.code) }, select: { id: true },
  })
  if (!reference) pairingUnavailable()
  return prisma.$transaction(async (tx) => {
    await lockPairing(tx, reference.id)
    const pairing = await tx.executorPairingCode.findUnique({
      where: { id: reference.id }, include: { executor: true },
    })
    if (!pairing || pairing.expiresAt <= now || pairing.rejectedAt) pairingUnavailable()
    // The key is the second mutation lock. Acquire it before consuming the
    // short-lived receipt so time spent waiting for either lock is covered.
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(hashtextextended(${`executor-key:${pairing.fingerprint}`}, 0))
    `)
    const selectedTeam = await tx.team.findFirst({
      where: { id: authority.selectedTeamId, project: { organizationId: authority.organizationId } },
      select: { id: true, externalOrgId: true, externalTeamId: true,
        project: { select: { organization: { select: { externalOrgId: true } } } } },
    })
    const externalOrgId = selectedTeam?.project.organization.externalOrgId
    const expectedClaimTeamId = externalOrgId
      ? selectedTeam?.externalOrgId === externalOrgId ? selectedTeam.externalTeamId : null
      : selectedTeam?.externalOrgId || selectedTeam?.externalTeamId ? null : selectedTeam?.id
    if (!selectedTeam || !expectedClaimTeamId || input.teamId !== expectedClaimTeamId
      || (externalOrgId
        ? !authority.uoaIdentity || authority.authorizationRead === null
          || authority.uoaIdentity.organizationId !== externalOrgId
          || authority.uoaIdentity.teamId !== selectedTeam.externalTeamId
        : authority.uoaIdentity !== undefined || authority.authorizationRead !== null)) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED,
        'The selected team or its current authority has changed.')
    }
    let hasSelectedTeamAuthority: boolean
    try {
      hasSelectedTeamAuthority = await executorHasLiveTeamEntitlement(tx, {
        organizationId: authority.organizationId,
        teamId: authority.selectedTeamId,
        userId: authority.userId,
        ...(authority.uoaIdentity ? { uoaIdentity: authority.uoaIdentity } : {}),
      }, authority.authorizationRead)
    } catch (error) {
      if (error instanceof PreparedUoaReadExpired) throw new UoaEntitlementAuthorizationError('unavailable')
      throw error
    }
    if (!hasSelectedTeamAuthority) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.SCOPE_ENTITLEMENT_DENIED, 'Your selected team access has changed.')
    }
    if (pairing.fingerprint !== input.fingerprint) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.FINGERPRINT_NOT_CONFIRMED, 'Confirm this machine’s fingerprint.')
    }
    if (pairing.claimedAt) {
      // Only the same person's retry of the same claim reads its receipt again.
      const executor = pairing.executor
      const digest = executor ? pairingDigest(canonicalExecutorJson({
        executorId: executor.id, pairingId: pairing.id, organizationId: input.scope.organizationId,
        teamId: input.teamId, scope: input.scope, machineName: input.label,
      })) : null
      if (!executor || executor.pairingOwnerUserId !== authority.userId
        || executor.status === 'revoked' || digest !== pairing.claimDigest) pairingUnavailable()
      return { executorId: executor.id, pairingId: pairing.id, status: 'confirmed' }
    }
    // One machine key belongs to one executor row, decided under the key's lock.
    const collision = await tx.executor.findUnique({
      where: { machineKeyFingerprint: pairing.fingerprint }, select: { id: true },
    })
    if (collision) pairingUnavailable()
    const descriptor = ExecutorSignedDescriptorSchema.parse(pairing.descriptor)
    const executor = await tx.executor.create({ data: {
      label: input.label, organizationId: input.scope.organizationId,
      projectId: input.scope.kind === 'project' ? input.scope.projectId : null,
      scopeKind: input.scope.kind, pairingOwnerUserId: authority.userId, pairingTeamId: input.teamId,
      profiles: descriptor.descriptor.profiles, status: 'offline',
      machinePublicKey: pairing.machinePublicKey, machineKeyFingerprint: pairing.fingerprint,
      platformFacts: {
        platform: descriptor.descriptor.platform, supervisor: descriptor.descriptor.supervisor,
        sandboxBackend: descriptor.descriptor.sandboxBackend,
      },
      statusDetail: 'Awaiting authenticated executor connection.',
    } })
    if (input.scope.kind === 'private') await tx.executorPrivateAssignment.create({ data: {
      executorId: executor.id, principalKind: 'user', userId: authority.userId, role: 'admin',
    } })
    await tx.executorCapabilityRevision.create({ data: {
      executorId: executor.id, revision: descriptor.descriptor.revision,
      descriptor: descriptor.descriptor as Prisma.InputJsonValue,
      reviewStatus: 'active',
      signature: descriptor.signature, localPolicyDigest: descriptor.descriptor.localPolicyDigest,
    } })
    const claimDigest = pairingDigest(canonicalExecutorJson({
      executorId: executor.id, pairingId: pairing.id, organizationId: executor.organizationId,
      teamId: input.teamId, scope: input.scope, machineName: input.label,
    }))
    await tx.executorPairingCode.update({ where: { id: pairing.id }, data: {
      executorId: executor.id, claimedAt: now, confirmedAt: now, claimDigest,
    } })
    // The person's claim, then the activation it caused, as two audit rows.
    const event = { executorId: executor.id, organizationId: executor.organizationId, userId: authority.userId }
    await audit(tx, { action: 'executor.pairing.claimed', ...event })
    await audit(tx, { action: 'executor.pairing.confirmed', ...event })
    return { executorId: executor.id, pairingId: pairing.id, status: 'confirmed' }
  })
}
