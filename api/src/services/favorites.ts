import { Prisma, type PrismaClient } from '@prisma/client'
import { buildAccessibleChannelWhere } from '@nessie/team-admin'

import type { FavoriteRecord, FavoriteTargetType } from '../contracts/favorites.js'
type FavoriteOwner = {
  includeAllOrgChannels?: boolean
  organizationId: string
  /** The selected team: only its channels can be favourited from here. */
  teamId: string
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

const canFavoriteUser = async (
  prisma: PrismaClient,
  input: FavoriteInput,
): Promise<boolean> =>
  (await prisma.organizationMember.count({
    where: {
      organizationId: input.organizationId,
      userId: input.targetId,
    },
  })) > 0

const canFavoriteChannel = async (
  prisma: PrismaClient,
  input: FavoriteInput,
): Promise<boolean> =>
  (await prisma.channel.count({
    where: {
      id: input.targetId,
      ...buildAccessibleChannelWhere(input),
    },
  })) > 0

const canFavoriteAgent = async (
  prisma: PrismaClient,
  input: FavoriteInput,
): Promise<boolean> => {
  const userVisibleAgent: Prisma.AgentWhereInput = input.includeAllOrgChannels
    ? {
        systemManaged: false,
        OR: [
          { organizationId: input.organizationId },
          {
            bindings: {
              some: {
                channel: { organizationId: input.organizationId },
              },
            },
          },
        ],
      }
    : {
        systemManaged: false,
        bindings: {
          some: {
            channel: buildAccessibleChannelWhere(input),
          },
        },
      }

  return (
    await prisma.agent.count({
      where: {
        id: input.targetId,
        OR: [
          userVisibleAgent,
          {
            agentKind: 'personal_assistant',
            organizationId: input.organizationId,
            systemManaged: true,
          },
        ],
      },
    })
  ) > 0
}

const canFavoriteTarget = async (
  prisma: PrismaClient,
  input: FavoriteInput,
): Promise<boolean> => {
  if (input.targetType === 'agent') {
    return canFavoriteAgent(prisma, input)
  }
  if (input.targetType === 'channel') {
    return canFavoriteChannel(prisma, input)
  }
  return canFavoriteUser(prisma, input)
}

export const listFavorites = async (
  prisma: PrismaClient,
  owner: FavoriteOwner,
): Promise<FavoriteRecord[]> => {
  // Retain stored preferences, but never return internal Clients rooms as
  // normal favorites. The database performs the exclusion without loading a
  // growing room-id list, including old favorites written before the split.
  const favorites = await prisma.$queryRaw<FavoriteRow[]>(Prisma.sql`
    SELECT favorite.created_at AS "createdAt", favorite.target_id::text AS "targetId",
      favorite.target_type::text AS "targetType"
    FROM favorites favorite
    WHERE favorite.organization_id = ${owner.organizationId}::uuid
      AND favorite.user_id = ${owner.userId}::uuid
      AND NOT EXISTS (SELECT 1 FROM channels room WHERE favorite.target_type = 'channel'
        AND room.id = favorite.target_id AND room.system_channel_type = 'client_channel')
    ORDER BY favorite.created_at ASC
  `)

  return favorites.map(mapFavoriteRecord)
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
  await prisma.favorite.deleteMany({
    where: favoriteWhere(input),
  })
}
