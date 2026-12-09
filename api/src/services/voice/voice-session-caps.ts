import type { PrismaClient } from '@prisma/client'

/** Error raised by the voice-session lifecycle and its resource guards. */
export class VoiceSessionError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 400) {
    super(message)
    this.name = 'VoiceSessionError'
    this.code = code
    this.status = status
  }
}

export const DEFAULT_MAX_INSTALLATIONS_PER_USER = 6

const DEFAULT_MAX_CONCURRENT_PER_WORKSPACE = 5
const DEFAULT_MAX_CONCURRENT_PER_USER = 2

/** Parses a positive integer env override with a safe default. */
export const positiveInt = (raw: string | undefined, fallback: number): number => {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback
}

/**
 * Enforces per-user and per-workspace simultaneous active call caps. These
 * guard shared capacity; how many calls somebody has made is never counted.
 */
export const assertActiveConcurrencyCap = async (
  prisma: PrismaClient,
  input: { userId: string; organizationId: string; teamId?: string | null; env: NodeJS.ProcessEnv },
): Promise<void> => {
  const maxUser = positiveInt(
    input.env['NESSIE_VOICE_MAX_CONCURRENT_PER_USER'],
    DEFAULT_MAX_CONCURRENT_PER_USER,
  )
  const maxWorkspace = positiveInt(
    input.env['NESSIE_VOICE_MAX_CONCURRENT_PER_WORKSPACE'],
    DEFAULT_MAX_CONCURRENT_PER_WORKSPACE,
  )
  const now = new Date()
  const [activeUser, activeWorkspace] = await Promise.all([
    prisma.voiceSession.count({
      where: {
        organizationId: input.organizationId,
        userId: input.userId,
        status: 'active',
        credentialExpiresAt: { gt: now },
      },
    }),
    prisma.voiceSession.count({
      where: {
        organizationId: input.organizationId,
        ...(input.teamId ? { uoaTeamId: input.teamId } : {}),
        status: 'active',
        credentialExpiresAt: { gt: now },
      },
    }),
  ])
  if (activeUser >= maxUser) {
    throw new VoiceSessionError(
      'VOICE_USER_CONCURRENCY_LIMIT',
      'You already have the maximum number of active voice calls open.',
      429,
    )
  }
  if (activeWorkspace >= maxWorkspace) {
    throw new VoiceSessionError(
      'VOICE_WORKSPACE_CONCURRENCY_LIMIT',
      'Too many voice calls are active in this workspace. Try again shortly.',
      429,
    )
  }
}
