import { getAuthControl, getPrismaClient, TeamScopeError } from '@nessie/db'
import { UserPreferencesSchema } from '@nessie/schemas'
import { z } from 'zod'

import { createTeamSessionAdmitter, type TeamAdmission } from './team-admission.js'
import { freshTeamAuthority, withoutTeamAuthority, withTeamAuthority } from './team-authority-context.js'

const receiptSchema = z.object({
  id: z.string().uuid(), fence: z.string().regex(/^[0-9a-f]{64}$/), expiresAt: z.number().int().positive(),
  userId: z.string().uuid(), sessionId: z.string().uuid(), scopeGeneration: z.string().regex(/^\d+$/),
  organizationId: z.string().uuid(), teamId: z.string().uuid(), preferences: UserPreferencesSchema,
}).strict()

/** Fixed native local capture; the source is the actual original author, never a supplied tuple. */
export const readOriginalLocalNotificationRecipient = async (author: TeamAdmission, userId: string) => {
  if (author.uoaIdentity || author.scope.externalOrganizationId || author.scope.externalTeamId
    || author.scope.principalKind !== 'user') throw new TeamScopeError()
  const auth = getAuthControl()
  const original = await withoutTeamAuthority(() => withTeamAuthority(author, freshTeamAuthority))
  if (original.scope.authorityKind === 'job_claim') {
    const captured = await withoutTeamAuthority(() => withTeamAuthority(original, async () =>
      await getPrismaClient().$queryRaw<Array<{ captured: boolean }>>`
        SELECT security.capture_original_notification_execution_origin() AS captured
      `,
    ))
    if (captured.length !== 1 || captured[0]!.captured !== true) throw new TeamScopeError()
  }
  const raw = await auth.beginPurposeCapability(original.control, {
    purpose: 'local_notification_recipient', userId: z.string().uuid().parse(userId),
  })
  if (raw === null) return null
  const receipt = receiptSchema.parse(raw)
  if (receipt.userId !== userId || receipt.organizationId !== original.scope.organizationId
    || receipt.teamId !== original.scope.teamId || receipt.expiresAt <= Date.now()) throw new TeamScopeError()
  const proof = Object.freeze({ id: receipt.id, fence: receipt.fence })
  const admitter = createTeamSessionAdmitter<typeof proof>({
    uoaConfigured: false,
    resolveAuthority: async (presented) => {
      if (presented !== proof) throw new TeamScopeError()
      const current = await withoutTeamAuthority(() => withTeamAuthority(original, freshTeamAuthority))
      return auth.beginPurposeCapability(current.control, {
        purpose: 'admit_local_notification_recipient', receiptId: proof.id, receiptFence: proof.fence,
      })
    },
  })
  const recipient = await admitter.authorize(proof)
  if (recipient.uoaIdentity || recipient.scope.principalId !== receipt.userId
    || recipient.scope.authorityRef !== receipt.sessionId || recipient.scope.authorityFence !== receipt.scopeGeneration
    || recipient.scope.organizationId !== receipt.organizationId || recipient.scope.teamId !== receipt.teamId) {
    throw new TeamScopeError('The original local recipient changed.')
  }
  await withoutTeamAuthority(() => withTeamAuthority(original, freshTeamAuthority))
  return Object.freeze({ preferences: receipt.preferences, recipient,
    familyUse: Object.freeze({ kind: 'local' as const, id: receipt.id, fence: receipt.fence }) })
}
