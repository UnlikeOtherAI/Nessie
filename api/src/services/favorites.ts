import { agentInTeamWhere, buildAgentVisibilityWhere } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import { buildAccessibleChannelWhere } from '@nessie/team-admin'

import type { FavoriteRecord, FavoriteTargetType } from '../contracts/favorites.js'
type FavoriteOwner = {
  includeAllOrgChannels?: boolean
  organizationId: string
  /** The selected team: only its channels can be favourited from here. */
  teamId: string
  eligiblePeople?: () => Promise<ReadonlySet<string>>
  uoaMembershipVerified?: boolean
  userId: string
}

type FavoriteTarget = {
  targetId: string
  targetType: FavoriteTargetType
}

type FavoriteInput = FavoriteOwner & FavoriteTarget

type FavoriteRow = {
  createdAt: Date
  targetId: string
  targetType: string
}

export class FavoriteServiceError extends Error {
  constructor(
    readonly httpStatus: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const favoriteWhere = (input: FavoriteInput): Prisma.FavoriteWhereInput => ({
  organizationId: input.organizationId,
  targetId: input.targetId,
  targetType: input.targetType,
  userId: input.userId,
})

const mapFavoriteRecord = (favorite: FavoriteRow): FavoriteRecord => ({
  createdAt: favorite.createdAt.toISOString(),
  targetId: favorite.targetId,
  targetType: favorite.targetType as FavoriteTargetType,
})

const agentWhere = (owner: FavoriteOwner): Prisma.AgentWhereInput => ({
  organizationId: owner.organizationId,
  deletedAt: null,
  OR: [
    { systemManaged: false, AND: [
      agentInTeamWhere(owner.teamId, owner.userId),
      buildAgentVisibilityWhere(owner),
      ...(owner.includeAllOrgChannels ? [] : [{
        bindings: { some: { channel: buildAccessibleChannelWhere(owner) } },
      }]),
    ] },
    { agentKind: 'personal_assistant', systemManaged: true },
  ],
})

const visibleTargetIds = async (
  prisma: PrismaClient, owner: FavoriteOwner, type: FavoriteTargetType, ids: string[],
): Promise<ReadonlySet<string>> => {
  if (!ids.length) return new Set()
  if (type === 'user') return owner.eligiblePeople ? owner.eligiblePeople() : new Set()
  const id = { in: ids }
  const rows = type === 'channel'
    ? await prisma.channel.findMany({ where: { ...buildAccessibleChannelWhere(owner), id }, select: { id: true } })
    : await prisma.agent.findMany({ where: { ...agentWhere(owner), id }, select: { id: true } })
  return new Set(rows.map(row => row.id))
}

const canFavoriteTarget = async (prisma: PrismaClient, input: FavoriteInput): Promise<boolean> =>
  (await visibleTargetIds(prisma, input, input.targetType, [input.targetId])).has(input.targetId)

export const listFavorites = async (
  prisma: PrismaClient,
  owner: FavoriteOwner,
): Promise<FavoriteRecord[]> => {
  const rows = await prisma.favorite.findMany({
    where: { organizationId: owner.organizationId, userId: owner.userId },
    select: { targetType: true, targetId: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  })
  const types = ['channel', 'agent', 'user'] as const
  const visible = new Map(await Promise.all(types.map(async type => {
    const ids = rows.filter(row => row.targetType === type).map(row => row.targetId)
    return [type, await visibleTargetIds(prisma, owner, type, ids)] as const
  })))
  return rows.filter(row => visible.get(row.targetType)?.has(row.targetId)).map(mapFavoriteRecord)
}

export const setFavorite = async (
  prisma: PrismaClient,
  input: FavoriteInput,
): Promise<FavoriteRecord> => {
  if (!(await canFavoriteTarget(prisma, input))) {
    throw new FavoriteServiceError(404, 'FAVORITE_TARGET_NOT_FOUND', 'Favorite target not found')
  }

  await prisma.favorite.createMany({
    data: [{
      organizationId: input.organizationId,
      targetId: input.targetId,
      targetType: input.targetType,
      userId: input.userId,
    }],
    skipDuplicates: true,
  })

  const favorite = await prisma.favorite.findFirstOrThrow({
    where: favoriteWhere(input),
    select: {
      createdAt: true,
      targetId: true,
      targetType: true,
    },
  })

  return mapFavoriteRecord(favorite)
}

export const unsetFavorite = async (
  prisma: PrismaClient,
  input: FavoriteInput,
): Promise<void> => {
  if (!await canFavoriteTarget(prisma, input)) return
  await prisma.favorite.deleteMany({
    where: favoriteWhere(input),
  })
}
