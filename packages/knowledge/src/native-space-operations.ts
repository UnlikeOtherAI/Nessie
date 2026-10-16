import { Prisma, type PrismaClient } from '@prisma/client'
import { isUoaDeploymentConfigured } from '@nessie/runtime'
import { KnowledgeConflictError, KnowledgeSpaceMemberAuthorityError } from './errors.js'
import { readableKnowledgeSpaceWhere } from './access.js'
import { mapSpace, spaceInclude } from './native-mappers.js'
import { clampLimit, parseCursor, trimPage } from './pagination.js'
import type {
  CreateSpaceInput,
  KnowledgeSpaceRecord,
  ListSpacesInput,
  UpdateSpaceInput,
  KnowledgeSpaceMemberValidator,
} from './types.js'

const assertAgentsBelongToOrg = async (
  client: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  agentIds: string[],
): Promise<void> => {
  const found = await client.agent.findMany({
    where: { id: { in: agentIds }, organizationId },
    select: { id: true },
  })
  const foundIds = new Set(found.map((agent) => agent.id))
  const unknown = agentIds.filter((id) => !foundIds.has(id))
  if (unknown.length > 0) {
    throw new KnowledgeConflictError(
      `Unknown agent id(s) for knowledge space membership: ${unknown.join(', ')}`,
    )
  }
}

const assertUsersBelongToOrg = async (
  client: Prisma.TransactionClient,
  organizationId: string,
  teamId: string | null,
  userIds: string[],
  validateMembers?: KnowledgeSpaceMemberValidator,
): Promise<void> => {
  const organization = await client.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new KnowledgeConflictError('Knowledge space organization is unavailable')
  if (organization.externalOrgId) {
    if (!teamId || !validateMembers || !Object.isFrozen(validateMembers)) {
      throw new KnowledgeSpaceMemberAuthorityError('required')
    }
    await validateMembers.validateInTransaction(client, {
      organizationId, teamId, memberUserIds: userIds,
    })
    return
  }
  if (isUoaDeploymentConfigured()) throw new KnowledgeSpaceMemberAuthorityError('required')
  const found = await client.organizationMember.findMany({
    where: {
      organizationId,
      userId: { in: userIds },
      deactivatedAt: null,
    },
    select: { userId: true },
  })
  const foundIds = new Set(found.map((member) => member.userId))
  const unknown = userIds.filter((id) => !foundIds.has(id))
  if (unknown.length > 0) {
    throw new KnowledgeConflictError(
      `Unknown, foreign, or deactivated user id(s) for knowledge space membership: ${unknown.join(', ')}`,
    )
  }
}

const assertProjectBelongsToOrg = async (
  client: PrismaClient | Prisma.TransactionClient,
  organizationId: string,
  projectId: string,
): Promise<{ teamId: string | null }> => {
  const project = await client.project.findFirst({
    where: { id: projectId, organizationId },
    select: { id: true, teamId: true },
  })
  if (!project) {
    throw new KnowledgeConflictError('Knowledge space project does not belong to this organization')
  }
  return { teamId: project.teamId }
}

export const archiveSpace = async (
  prisma: PrismaClient,
  organizationId: string,
  spaceId: string,
): Promise<KnowledgeSpaceRecord | null> => {
  const existing = await prisma.knowledgeSpace.findFirst({
    where: { id: spaceId, organizationId, deletedAt: null },
    select: { ownerAgentId: true },
  })
  if (existing?.ownerAgentId) {
    throw new KnowledgeConflictError('An agent document home cannot be archived')
  }
  const result = await prisma.knowledgeSpace.updateMany({
    where: { id: spaceId, organizationId, deletedAt: null },
    data: { deletedAt: new Date() },
  })
  if (result.count === 0) return null
  const space = await prisma.knowledgeSpace.findFirst({
    where: { id: spaceId, organizationId },
    include: spaceInclude,
  })
  return space ? mapSpace(space) : null
}

export const createSpace = async (
  prisma: PrismaClient,
  input: CreateSpaceInput,
  validateMembers?: KnowledgeSpaceMemberValidator,
): Promise<KnowledgeSpaceRecord> => {
  const memberUserIds = Array.from(new Set(input.memberUserIds ?? []))
  const memberAgentIds = Array.from(new Set(input.memberAgentIds ?? []))
  return prisma.$transaction(async (tx) => {
    const project = await assertProjectBelongsToOrg(tx, input.organizationId, input.projectId)
    if (input.teamId && input.teamId !== project.teamId) {
      throw new KnowledgeConflictError('Knowledge space team does not match its project')
    }
    const teamId = input.teamId ?? project.teamId
    if (memberUserIds.length > 0) {
      await assertUsersBelongToOrg(tx, input.organizationId, teamId, memberUserIds, validateMembers)
    }
    if (memberAgentIds.length > 0) await assertAgentsBelongToOrg(tx, input.organizationId, memberAgentIds)
    const space = await tx.knowledgeSpace.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        metadata: input.metadata as Prisma.InputJsonValue,
        organizationId: input.organizationId,
        projectId: input.projectId,
        teamId,
        channelId: input.channelId ?? null,
        threadId: input.threadId ?? null,
        userId: input.userId ?? null,
        visibility: input.visibility ?? 'project',
        writeRestricted: input.writeRestricted ?? false,
        sensitivityTier: input.sensitivityTier ?? 'normal',
        privateToAgentId: input.privateToAgentId ?? null,
        createdBy: input.createdBy,
        members: memberUserIds.length || memberAgentIds.length
          ? {
              create: [
                ...memberUserIds.map((userId) => ({ userId, organizationId: input.organizationId })),
                ...memberAgentIds.map((agentId) => ({ agentId, organizationId: input.organizationId })),
              ],
            }
          : undefined,
      },
      include: spaceInclude,
    })
    return mapSpace(space)
  })
}

export const getSpace = async (
  prisma: PrismaClient,
  organizationId: string,
  spaceId: string,
): Promise<KnowledgeSpaceRecord | null> => {
  const space = await prisma.knowledgeSpace.findFirst({
    where: { id: spaceId, organizationId, deletedAt: null },
    include: spaceInclude,
  })
  return space ? mapSpace(space) : null
}

export const listSpaces = async (
  prisma: PrismaClient,
  input: ListSpacesInput,
) => {
  const limit = clampLimit(input.limit)
  const cursor = parseCursor(input.cursor)
  const backwards = input.direction === 'backward'
  const readableWhere = input.viewer
    ? readableKnowledgeSpaceWhere(input.organizationId, input.viewer)
    : null
  const scopeFilters: Prisma.KnowledgeSpaceWhereInput[] = [
    ...(input.projectId ? [{ projectId: input.projectId }] : []),
    ...(input.agentOwnedOnly ? [{ ownerAgentId: { not: null } }] : []),
    ...(input.excludeAgentOwned ? [{ ownerAgentId: null }] : []),
    ...(!input.includePersonal && typeof input.viewer?.userId === 'string'
      ? [{ OR: [{ userId: null }, { userId: { not: input.viewer.userId } }] }]
      : []),
  ]
  const where: Prisma.KnowledgeSpaceWhereInput = {
    AND: [
      readableWhere ?? { organizationId: input.organizationId, deletedAt: null },
      ...scopeFilters,
      ...(cursor
        ? [{
            OR: [
              { updatedAt: { [backwards ? 'gt' : 'lt']: cursor.cursorDate } },
              { updatedAt: cursor.cursorDate, id: { [backwards ? 'gt' : 'lt']: cursor.cursorId } },
            ],
          }]
        : []),
    ],
  }
  const countWhere: Prisma.KnowledgeSpaceWhereInput = {
    AND: [readableWhere ?? { organizationId: input.organizationId, deletedAt: null }, ...scopeFilters],
  }
  const [spaces, total] = await Promise.all([
    prisma.knowledgeSpace.findMany({
      where,
      orderBy: backwards
        ? [{ updatedAt: 'asc' }, { id: 'asc' }]
        : [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: spaceInclude,
      take: limit + 1,
    }),
    prisma.knowledgeSpace.count({ where: countWhere }),
  ])
  const page = trimPage(spaces.map(mapSpace), limit, {
    cursor: cursor ? input.cursor : undefined,
    direction: input.direction,
    hasCursor: Boolean(cursor),
  })
  return { ...page, meta: { ...page.meta, total } }
}

export const updateSpace = async (
  prisma: PrismaClient,
  organizationId: string,
  spaceId: string,
  input: UpdateSpaceInput,
  validateMembers?: KnowledgeSpaceMemberValidator,
): Promise<KnowledgeSpaceRecord | null> => {
  const space = await prisma.$transaction(async (tx) => {
    const existing = await tx.knowledgeSpace.findFirst({
      where: { id: spaceId, organizationId, deletedAt: null },
      select: { id: true, projectId: true, teamId: true },
    })
    if (!existing) return null
    const data = {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
      ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
      ...(input.writeRestricted !== undefined ? { writeRestricted: input.writeRestricted } : {}),
      ...(input.sensitivityTier !== undefined ? { sensitivityTier: input.sensitivityTier } : {}),
    }
    if (Object.keys(data).length > 0) await tx.knowledgeSpace.update({ where: { id: spaceId }, data })
    if (input.memberAgentIds !== undefined) {
      const memberAgentIds = Array.from(new Set(input.memberAgentIds))
      if (memberAgentIds.length > 0) await assertAgentsBelongToOrg(tx, organizationId, memberAgentIds)
      await tx.knowledgeSpaceMember.deleteMany({ where: { spaceId, agentId: { not: null } } })
      if (memberAgentIds.length) {
        await tx.knowledgeSpaceMember.createMany({
          data: memberAgentIds.map((agentId) => ({ spaceId, agentId, organizationId })),
        })
      }
    }
    if (input.memberUserIds !== undefined) {
      const memberUserIds = Array.from(new Set(input.memberUserIds))
      if (memberUserIds.length > 0) await assertUsersBelongToOrg(tx, organizationId,
        existing.teamId ?? (await assertProjectBelongsToOrg(tx, organizationId, existing.projectId)).teamId,
        memberUserIds, validateMembers)
      await tx.knowledgeSpaceMember.deleteMany({ where: { spaceId, userId: { not: null } } })
      if (memberUserIds.length) {
        await tx.knowledgeSpaceMember.createMany({
          data: memberUserIds.map((userId) => ({ spaceId, userId, organizationId })),
        })
      }
    }
    return tx.knowledgeSpace.findFirst({
      where: { id: spaceId, organizationId, deletedAt: null },
      include: spaceInclude,
    })
  })
  return space ? mapSpace(space) : null
}
