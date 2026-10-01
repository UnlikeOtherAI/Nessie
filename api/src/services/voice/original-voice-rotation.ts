import { createHash } from 'node:crypto'

import { getAuthControl, TeamScopeError } from '@nessie/db'
import { createTeamSessionAdmitter, freshTeamAuthority, recheckOriginalUoaMembership,
  withTeamAuthority, withoutTeamAuthority } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'

import { createCredentialTeamAdmission, VoiceCredentialProjectionSchema,
  type CredentialAdmissionDependencies, type VoiceCredentialProjection } from '../credential-team-admission.js'

const intentSchema = z.object({ intentId: z.string().uuid(), intentFence: z.string().regex(/^[0-9a-f]{64}$/),
  expiresAt: z.number().int().positive(),
}).strict()

/** A copied projection is comparison data; the admission is the retained original native bearer. */
export const rotateOriginalVoiceCredential = async (
  prisma: PrismaClient,
  credential: VoiceCredentialProjection,
  token: string,
  dependencies: CredentialAdmissionDependencies = {},
): Promise<VoiceCredentialProjection> => {
  const voice = await freshTeamAuthority()
  if (voice.scope.authorityKind !== 'voice_credential' || voice.scope.principalKind !== 'user'
    || voice.scope.authorityRef !== credential.id || voice.scope.principalId !== credential.userId
    || voice.scope.organizationId !== credential.organizationId || voice.scope.teamId !== credential.teamId
    || voice.scope.subjectVersion !== String(credential.tokenVersion)) {
    throw new TeamScopeError('The original native credential is required.')
  }
  const broker = getAuthControl()
  const captured = VoiceCredentialProjectionSchema.parse(await broker.inspectCredential(voice.control,
    { purpose: 'own_credential' }))
  const currentSource = await voice.refresh()
  for (const key of ['id', 'organizationId', 'teamId', 'userId', 'projectId', 'tokenVersion',
    'installationId', 'sessionId', 'selectionGeneration'] as const) {
    if (captured[key] !== credential[key]) throw new TeamScopeError('The original native projection changed.')
  }
  if (captured.expiresAt.getTime() !== credential.expiresAt.getTime()) {
    throw new TeamScopeError('The original native projection changed.')
  }
  const intent = Object.freeze(intentSchema.parse(await broker.beginVoiceRotation(currentSource.control, {})))
  if (intent.expiresAt <= Date.now()) throw new TeamScopeError('The original native renewal expired.')
  // This adapter resolves only the fixed opaque intent through the same
  // original bearer. No route-supplied SID/selection can enter its issuer proof.
  const issuer = createTeamSessionAdmitter({ ...dependencies,
    resolveAuthority: async () => {
      const original = await voice.refresh()
      const result = await broker.inspectVoiceRotation(original.control, {
        intentId: intent.intentId, intentFence: intent.intentFence,
      })
      await voice.refresh()
      return result
    },
  })
  return withoutTeamAuthority(async () => {
    const human = await issuer.authorize(intent)
    if (human.scope.authorityRef !== credential.sessionId
      || human.scope.authorityFence !== credential.selectionGeneration
      || human.scope.principalId !== credential.userId || human.scope.teamId !== credential.teamId
      || human.scope.organizationId !== credential.organizationId) {
      throw new TeamScopeError('The original native issuer changed.')
    }
    const next = await withTeamAuthority(human, async () => await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ credential: unknown }>>`
        SELECT security.consume_original_voice_rotation(
          ${intent.intentId}::uuid, ${intent.intentFence}::text,
          ${createHash('sha256').update(token, 'utf8').digest('hex')}::text) AS credential
      `
      if (rows.length !== 1) throw new TeamScopeError('Original native renewal was refused.')
      // Native source locks stay on this connection. Independently recheck
      // the original UOA membership without resolving another session while
      // its row is held; the deferred native guard rechecks source clocks.
      if (human.uoaIdentity) await recheckOriginalUoaMembership(human)
      return VoiceCredentialProjectionSchema.parse(rows[0]!.credential)
    }))
    const current = await createCredentialTeamAdmission('voice_credential', dependencies)(token)
    const verified = VoiceCredentialProjectionSchema.parse(current.credential)
    if (verified.id !== next.id || verified.installationId !== credential.installationId
      || verified.sessionId !== credential.sessionId || verified.selectionGeneration !== credential.selectionGeneration
      || verified.projectId !== credential.projectId || verified.organizationId !== credential.organizationId
      || verified.teamId !== credential.teamId || verified.userId !== credential.userId
      || verified.tokenVersion !== credential.tokenVersion) {
      throw new TeamScopeError('The original native successor changed.')
    }
    return verified
  })
}
