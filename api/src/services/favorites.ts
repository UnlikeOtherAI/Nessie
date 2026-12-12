import { randomUUID } from 'node:crypto'
import { OPERATION_RECEIPT_SCOPE, agentInTeamWhere, buildAgentVisibilityWhere } from '@nessie/db'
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

const favoriteScopeId = (organizationId: string, userId: string): string =>
  `${organizationId}:${userId}`

const favoriteOperationKey = (targetType: string, targetId: string): string =>
  `${targetType}:${targetId}`

const favoriteReceiptKey = (input: FavoriteInput) => ({
  scopeKind: OPERATION_RECEIPT_SCOPE.FAVORITE,
  scopeId: favoriteScopeId(input.organizationId, input.userId),
  operationKey: favoriteOperationKey(input.targetType, input.targetId),
})

const parseFavoriteReceipt = (row: {
  createdAt: Date
  status: string | null
  inputHash: string | null
  operationKey: string
}): FavoriteRow => {
  const sep = row.operationKey.indexOf(':')
  return {
    createdAt: row.createdAt,
    targetType: row.status ?? (sep >= 0 ? row.operationKey.slice(0, sep) : ''),
    targetId: row.inputHash ?? (sep >= 0 ? row.operationKey.slice(sep + 1) : ''),
  }
}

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
      agentInTeamWhere(owner.teamId),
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
  const rawRows = await prisma.operationReceipt.findMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.FAVORITE,
      scopeId: favoriteScopeId(owner.organizationId, owner.userId),
    },
    select: { status: true, inputHash: true, operationKey: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  })
  const rows = rawRows.map(parseFavoriteReceipt)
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

  const key = favoriteReceiptKey(input)
  await prisma.operationReceipt.createMany({
    data: [{
      ...key,
      id: randomUUID(),
      organizationId: input.organizationId,
      status: input.targetType,
      inputHash: input.targetId,
      payload: { userId: input.userId },
    }],
    skipDuplicates: true,
  })

  const favorite = await prisma.operationReceipt.findUniqueOrThrow({
    where: { scopeKind_scopeId_operationKey: key },
    select: {
      createdAt: true,
      status: true,
      inputHash: true,
      operationKey: true,
    },
  })

  return mapFavoriteRecord(parseFavoriteReceipt(favorite))
}

export const unsetFavorite = async (
  prisma: PrismaClient,
  input: FavoriteInput,
): Promise<void> => {
  if (!await canFavoriteTarget(prisma, input)) return
  await prisma.operationReceipt.deleteMany({
    where: favoriteReceiptKey(input),
  })
}
