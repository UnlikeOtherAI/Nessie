import type { PrismaClient } from '@prisma/client'
import { Prisma } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import {
  admitSecretCreation, assertSameSecretCreationScope, lockSecretCreation, vaultSecretName,
} from './secret-vault-write.js'
import { readSecretVaultAuthority, type SecretVaultAuthority } from './secret-vault-authority/context.js'
import { InfisicalVault } from './infisical-vault.js'
import { claimSessionSecret, lockSessionSecretClaim, readSessionSecretClaim, requireSessionSecretCommand,
  SessionSecretError, type SessionSecretTarget, type SessionSecretClaim } from './secret-session-claims.js'

/** Canonical storage result only. It never asserts request resolution or provider consumption. */
export type SessionSecretSaveResult = {
  state: 'saved'; claimId: string; secretId: string; reference: string; fieldId: string; answerIndex: number
}

/** Internal broker stage. The broker must hold current original-session control admission.
 * This service independently enforces canonical vault authority and the pre-existing command claim.
 * It is deliberately not registered as an API/tool until that producer is integrated.
 */
export const saveSessionSecret = async (input: {
  prisma: PrismaClient; authority: SecretVaultAuthority; target: SessionSecretTarget;
  encryption: EncryptionKeyRingInput; value: string
}): Promise<SessionSecretSaveResult> => {
  const claim = await claimSessionSecret(input)
  if (claim.state === 'conflict') throw new SessionSecretError('save_conflict')
  const scope = await admitSecretCreation({ prisma: input.prisma, authority: input.authority,
    name: claim.name, scopeId: claim.actorId, scopeType: 'personal' })
  if (scope.ownerUoaSubject !== claim.subject) throw new SessionSecretError('save_unavailable')
  if (claim.state === 'pending') {
    const outcome = await new InfisicalVault().reconcileSessionPut({ name: vaultSecretName(claim.reference),
      vaultReference: claim.vaultReference, value: input.value,
      namespace: { organizationId: claim.organizationId, scopeType: 'personal', scopeId: claim.actorId },
    })
    if (outcome === 'conflict') {
      await input.prisma.$executeRaw(Prisma.sql`UPDATE session_secret_save_claims SET state = 'conflict'
        WHERE id = ${claim.id}::uuid AND state = 'pending'`)
      throw new SessionSecretError('save_conflict')
    }
  }
  return settleSavedClaim(input, claim, scope)
}

/** Metadata-only recovery of the original operation; absence never proves a delayed POST cannot commit. */
export const reconcileSessionSecret = async (input: {
  prisma: PrismaClient; authority: SecretVaultAuthority; claimId: string; encryption: EncryptionKeyRingInput
}): Promise<SessionSecretSaveResult | { state: 'pending'; claimId: string }> => {
  const claim = await readSessionSecretClaim(input.prisma, input.claimId)
  const standing = await readSecretVaultAuthority(input.prisma, input.authority)
  if (!claim || claim.actorId !== standing.actorId || claim.subject !== standing.subject
    || claim.organizationId !== standing.organizationId || claim.teamId !== standing.teamId) {
    throw new SessionSecretError('save_unavailable')
  }
  await requireSessionSecretCommand(input.prisma, input.authority, claim.target)
  if (claim.state === 'conflict') throw new SessionSecretError('save_conflict')
  const scope = await admitSecretCreation({ prisma: input.prisma, authority: input.authority,
    name: claim.name, scopeId: claim.actorId, scopeType: 'personal' })
  if (claim.state !== 'saved') {
    const state = await new InfisicalVault().inspectSessionClaim({
      name: vaultSecretName(claim.reference), vaultReference: claim.vaultReference,
      namespace: { organizationId: claim.organizationId, scopeType: 'personal', scopeId: claim.actorId },
      target: claim.target, fingerprint: claim.fingerprint, encryption: input.encryption,
    })
    if (state === 'absent') return { state: 'pending', claimId: claim.id }
    if (state === 'conflict') {
      await input.prisma.$executeRaw(Prisma.sql`UPDATE session_secret_save_claims SET state = 'conflict'
        WHERE id = ${claim.id}::uuid AND state = 'pending'`)
      throw new SessionSecretError('save_conflict')
    }
  }
  return settleSavedClaim(input, claim, scope)
}

const settleSavedClaim = async (input: { prisma: PrismaClient; authority: SecretVaultAuthority },
  claim: SessionSecretClaim, scope: { scopeId: string; ownerUoaSubject: string | null },
): Promise<SessionSecretSaveResult> => input.prisma.$transaction(async tx => {
  await lockSessionSecretClaim(tx, claim.id)
  await requireSessionSecretCommand(tx, input.authority, claim.target)
  const current = await readSessionSecretClaim(tx, claim.id)
  if (!current || current.state === 'conflict') throw new SessionSecretError('save_conflict')
  await lockSecretCreation(tx, input.authority, claim.name)
  const finalScope = await admitSecretCreation({ prisma: tx, authority: input.authority,
    name: claim.name, scopeId: claim.actorId, scopeType: 'personal' })
  assertSameSecretCreationScope(scope, finalScope)
  const existing = await tx.secret.findUnique({ where: { id: claim.secretId } })
  if (current.state === 'saved') {
    // A deleted or revoked record remains historically saved; retry cannot recreate it.
    if (!existing || existing.status !== 'active' || existing.reference !== claim.reference
      || existing.organizationId !== claim.organizationId || existing.scopeType !== 'personal'
      || existing.scopeId !== claim.actorId || existing.ownerUoaSubject !== claim.subject
      || existing.createdById !== claim.actorId || existing.name !== claim.name
      || existing.vaultReference !== claim.vaultReference
      || (existing.expiresAt && existing.expiresAt <= new Date())) {
      throw new SessionSecretError('saved_record_unavailable')
    }
  } else {
    await tx.secret.create({ data: { id: claim.secretId,
      reference: claim.reference, vaultReference: claim.vaultReference,
      organizationId: claim.organizationId, scopeType: 'personal',
      scopeId: claim.actorId, ownerUoaSubject: claim.subject,
      name: claim.name, createdById: claim.actorId, locked: false,
    } })
    const standing = await readSecretVaultAuthority(tx, input.authority)
    // Audit, canonical metadata and claim settle in one transaction. Audit failure
    // leaves a reconcilable pending claim and never deletes the vault object.
    await writeAuditEntryInTransaction(tx, { organizationId: claim.organizationId, teamId: claim.teamId,
      actorType: 'user', actorId: standing.actorId, action: 'secret.created', resourceType: 'secret',
      resourceId: claim.secretId, outcome: 'success', requestId: input.authority.actor.actionContext.requestId,
      metadata: { reference: claim.reference, scopeType: 'personal', sessionSaveClaimId: claim.id },
    })
    await tx.$executeRaw(Prisma.sql`UPDATE session_secret_save_claims SET state = 'saved' WHERE id = ${claim.id}::uuid`)
  }
  return { state: 'saved', claimId: claim.id, secretId: claim.secretId, reference: claim.reference,
    fieldId: claim.target.fieldId, answerIndex: claim.target.answerIndex }
})
