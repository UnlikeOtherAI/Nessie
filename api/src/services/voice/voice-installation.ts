import { getAuthControl, TeamScopeError } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import { VoiceInstallationPlatformSchema, type VoiceInstallationPlatform } from '@nessie/schemas'
import type { PrismaClient, VoiceInstallation } from '@prisma/client'
import { z } from 'zod'

import { VoiceSessionError } from './voice-session-error.js'

const installationSchema = z.object({ id: z.string().uuid(), organizationId: z.string().uuid(),
  userId: z.string().uuid(), platform: VoiceInstallationPlatformSchema, label: z.string().nullable(),
  revokedAt: z.coerce.date().nullable(), lastSeenAt: z.coerce.date(), createdAt: z.coerce.date(),
}).strict()
const registrationSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('limit') }).strict(),
  z.object({ status: z.literal('registered'), installation: installationSchema }).strict(),
])

export type RegisterInstallationInput = {
  organizationId: string; userId: string; platform: VoiceInstallationPlatform; label?: string | undefined
  env?: NodeJS.ProcessEnv
}

const originalHuman = async (organizationId: string, userId: string) => {
  const authority = await freshTeamAuthority()
  if (authority.scope.authorityKind !== 'human_session' || authority.scope.principalKind !== 'user'
    || authority.scope.organizationId !== organizationId || authority.scope.principalId !== userId) {
    throw new TeamScopeError('The original human device owner is required.')
  }
  return authority
}

/** A six-device native cap is serialized by its fixed producer, never by a serving count. */
export const registerVoiceInstallation = async (
  _prisma: PrismaClient, input: RegisterInstallationInput,
): Promise<VoiceInstallation> => {
  const configured = (input.env ?? process.env)['NESSIE_VOICE_MAX_INSTALLATIONS_PER_USER']
  if (configured !== undefined && configured !== '6') {
    throw new Error('The configured voice installation cap differs from the installed fixed rule.')
  }
  const original = await originalHuman(input.organizationId, input.userId)
  const result = registrationSchema.parse(await getAuthControl().registerVoiceInstallation(original.control, {
    platform: input.platform, ...(input.label !== undefined ? { label: input.label } : {}),
  }))
  await original.refresh()
  if (result.status === 'limit') throw new VoiceSessionError('VOICE_INSTALLATION_LIMIT',
    'Remove a device before adding another voice installation.', 409)
  if (result.installation.organizationId !== input.organizationId || result.installation.userId !== input.userId) {
    throw new TeamScopeError('The original device registration changed.')
  }
  return result.installation
}

/** The native bearer reads only its original slot; a human reads only a personally owned device. */
export const requireOwnedInstallation = async (
  _prisma: PrismaClient, input: { installationId: string; organizationId: string; userId: string },
): Promise<VoiceInstallation> => {
  const original = await freshTeamAuthority()
  if (!['human_session', 'voice_credential'].includes(original.scope.authorityKind)
    || original.scope.principalKind !== 'user' || original.scope.organizationId !== input.organizationId
    || original.scope.principalId !== input.userId) throw new TeamScopeError('The original device owner is required.')
  const result = installationSchema.nullable().parse(await getAuthControl().readOwnVoiceInstallation(original.control,
    { installationId: input.installationId }))
  await original.refresh()
  if (!result) throw new VoiceSessionError('VOICE_INSTALLATION_NOT_FOUND', 'Device not found.', 404)
  if (result.revokedAt) throw new VoiceSessionError('VOICE_INSTALLATION_REVOKED', 'This device was removed.', 403)
  if (result.id !== input.installationId || result.organizationId !== input.organizationId
    || result.userId !== input.userId) {
    throw new TeamScopeError('The original device changed.')
  }
  return result
}

export const revokeOwnedVoiceInstallation = async (
  input: { installationId: string; organizationId: string; userId: string },
): Promise<boolean> => {
  const original = await originalHuman(input.organizationId, input.userId)
  const result = z.object({ revoked: z.boolean() }).strict().parse(
    await getAuthControl().revokeOwnVoiceInstallation(original.control, { installationId: input.installationId }),
  )
  await original.refresh()
  return result.revoked
}
