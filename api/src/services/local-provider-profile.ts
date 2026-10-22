import type { Prisma, PrismaClient } from '@prisma/client'

/** Local/generic-provider profile update. UOA reference rows are never a display source. */
export type LocalProviderProfileClaims = {
  avatarUrl?: string
  displayName?: string
}

type LocalProviderProfileClient = Pick<PrismaClient, 'user'> | Prisma.TransactionClient

export const syncLocalProviderProfile = async (
  client: LocalProviderProfileClient,
  userId: string,
  claims: LocalProviderProfileClaims,
): Promise<void> => {
  const displayName = claims.displayName?.trim() || undefined
  const avatarUrl = claims.avatarUrl?.trim() || undefined
  if (!displayName && !avatarUrl) {
    return
  }

  const current = await client.user.findUnique({
    where: { id: userId },
    select: { avatarUrl: true, displayName: true, uoaSub: true },
  })
  if (current?.uoaSub) throw new Error('UOA_PROFILE_OWNED_EXTERNALLY')
  if (!current) {
    return
  }

  const data: { avatarUrl?: string; displayName?: string } = {}
  if (displayName && displayName !== current.displayName) {
    data.displayName = displayName
  }
  if (avatarUrl && avatarUrl !== current.avatarUrl) {
    data.avatarUrl = avatarUrl
  }
  if (Object.keys(data).length === 0) {
    return
  }

  await client.user.update({ where: { id: userId }, data })
}

