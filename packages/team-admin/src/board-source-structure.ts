import { Prisma, type PrismaClient } from '@prisma/client'
import type { ContainerDescription } from '@nessie/board-sources'
import {
  type BoardSourceDetailRecord,
  type BoardSourceProvider,
  type BoardSourceRecord,
  type BoardSourceWriteMode,
  parseUserId,
} from '@nessie/schemas'

import { seedStateMapping, seedFieldMappings } from './board-source-mapping-defaults.js'
export { seedStateMapping, seedFieldMappings } from './board-source-mapping-defaults.js'
import { mapBoardSource, sourceInclude } from './board-source-records.js'
export { mapBoardSource } from './board-source-records.js'

import { parseFieldMappings } from './board-source-apply.js'
import { autoMatchIdentitiesByEmail, externalTenantKeyFor } from './board-source-identity.js'

/**
 * Board sources as the API manages them: attach, describe, map, pause, remove.
 *
 * Kept out of the route module because the personal assistant does not manage
 * sources today but the write-back path and the worker both need the mapping
 * reads, and a second copy of "what does this source's mapping say" is exactly
 * the fork Rule zero names.
 */

export type BoardSourceError =
  | { error: 'SOURCE_NOT_FOUND' | 'BOARD_NOT_FOUND' }
  | { error: 'CONNECTION_NOT_FOUND' }
  | { error: 'CONNECTION_NOT_OWNED' }
  | { error: 'CONTAINER_ALREADY_ATTACHED' }
  | { error: 'INVALID_STATE_MAPPING' }
  | { error: 'SOURCE_MANAGED_COLUMN_REQUIRED' }
  | { error: 'IDENTITY_MAPPING_FORBIDDEN' }
  | { error: 'IDENTITY_TARGET_INVALID' }
  | { error: 'CONNECTION_IN_USE'; detail: string }

export const isBoardSourceError = <T>(value: T | BoardSourceError): value is BoardSourceError =>
  typeof value === 'object' && value !== null && 'error' in value

export const listBoardSources = async (
  prisma: PrismaClient,
  projectId: string,
  sourceIds?: readonly string[],
): Promise<BoardSourceRecord[]> => {
  const sources = await prisma.boardSource.findMany({
    where: {
      projectId,
      OR: [{ boardId: null }, { board: { archivedAt: null } }],
      ...(sourceIds ? { id: { in: [...sourceIds] } } : {}),
    },
    include: sourceInclude,
    orderBy: { createdAt: 'asc' },
  })
  return sources.map(mapBoardSource)
}

/**
 * One source with everything its mapping page needs: the stored mapping plus
 * the container as last described, so the tables have rows even before a sync.
 */
export const getBoardSourceDetail = async (
  prisma: PrismaClient,
  projectId: string,
  sourceId: string,
  description: ContainerDescription | null,
): Promise<BoardSourceDetailRecord | BoardSourceError> => {
  const source = await prisma.boardSource.findFirst({
    where: { id: sourceId, projectId },
    include: sourceInclude,
  })
  if (!source) return { error: 'SOURCE_NOT_FOUND' }

  const identityLinks = await prisma.boardSourceIdentityLink.findMany({
    where: {
      organizationId: source.organizationId,
      provider: source.provider,
      externalTenantKey: externalTenantKeyFor(source),
    },
    orderBy: { externalDisplayName: 'asc' },
  })

  return {
    ...mapBoardSource(source),
    fieldMappings: parseFieldMappings(source.fieldMappings),
    identityLinks: identityLinks.map((link) => ({
      id: link.id,
      externalUserId: link.externalUserId,
      externalDisplayName: link.externalDisplayName,
      userId: link.userId ? parseUserId(link.userId) : null,
      agentId: link.agentId ? (link.agentId as BoardSourceDetailRecord['identityLinks'][number]['agentId']) : null,
      matchedBy: link.matchedBy === 'email' ? 'email' : 'manual',
    })),
    states: (description?.states ?? []).map((state) => ({ id: state.id, name: state.name })),
    fields: (description?.fields ?? []).map((field) => ({
      key: field.key,
      label: field.label,
      type: field.type,
    })),
    members: (description?.members ?? []).map((member) => ({
      externalUserId: member.externalUserId,
      displayName: member.displayName,
      ...(member.email ? { email: member.email } : {}),
    })),
  }
}

/**
 * Attach a container to a project. Seeds the mapping from the adapter's own
 * description so the first sync is right without anybody configuring anything:
 * every state lands where the provider's own classification says, and `review`
 * starts empty because a state's *name* is not evidence of its meaning.
 */
export const createBoardSource = async (
  prisma: PrismaClient,
  input: {
    boardId?: string
    projectId: string
    organizationId: string
    connectionId: string
    provider: BoardSourceProvider
    container: Record<string, unknown>
    containerKey: string
    name: string
    createdByUserId: string
    description: ContainerDescription
    /** Definition ids created for this source's external fields, by field key. */
    fieldTargets: Record<string, string>
  },
): Promise<BoardSourceRecord | BoardSourceError> => {
  const board = await prisma.board.findFirst({
    where: {
      projectId: input.projectId, organizationId: input.organizationId, archivedAt: null,
      ...(input.boardId ? { id: input.boardId } : { isDefault: true }),
    },
    select: { id: true, project: { select: { teamId: true } } },
  })
  if (!board) return { error: 'BOARD_NOT_FOUND' }
  const connection = await prisma.boardSourceConnection.findFirst({
    where: { id: input.connectionId, organizationId: input.organizationId },
    select: { id: true, ownerUserId: true, provider: true, externalTenantId: true },
  })
  if (!connection || connection.provider !== input.provider) {
    return { error: 'CONNECTION_NOT_FOUND' }
  }
  // A source runs on one person's delegated authority, so only that person may
  // point it at a project: attaching somebody else's connection would sync
  // under a credential its owner never aimed here.
  if (connection.ownerUserId !== input.createdByUserId) {
    return { error: 'CONNECTION_NOT_OWNED' }
  }

  const clash = await prisma.boardSource.count({
    where: {
      projectId: input.projectId,
      provider: input.provider,
      containerKey: input.containerKey,
    },
  })
  if (clash > 0) return { error: 'CONTAINER_ALREADY_ATTACHED' }

  const stateMapping = seedStateMapping(input.description)
  const fieldMappings = seedFieldMappings(input.description, input.fieldTargets)

  // The people the container already names, resolved before the source exists —
  // so a board that syncs a minute from now shows colleagues by their Nessie
  // identity rather than waiting for somebody to map them by hand. Ahead of the
  // create rather than after it, because a failure here must leave nothing
  // attached: a half-attached source answers the retry with
  // `CONTAINER_ALREADY_ATTACHED`.
  await autoMatchIdentitiesByEmail(
    prisma,
    {
      organizationId: input.organizationId,
      provider: input.provider,
      externalTenantKey: externalTenantKeyFor({
        provider: input.provider,
        container: input.container,
        connection: { externalTenantId: connection.externalTenantId },
      }),
    },
    input.description.members.map((member) => ({
      externalUserId: member.externalUserId,
      displayName: member.displayName,
      email: member.email ?? null,
    })),
    { teamId: board.project.teamId },
  )

  const source = await prisma.boardSource.create({
    data: {
      boardId: board.id,
      projectId: input.projectId,
      organizationId: input.organizationId,
      connectionId: input.connectionId,
      provider: input.provider,
      name: input.name,
      container: input.container as Prisma.InputJsonValue,
      containerKey: input.containerKey,
      stateMapping: stateMapping as unknown as Prisma.InputJsonValue,
      fieldMappings: fieldMappings as unknown as Prisma.InputJsonValue,
      createdByUserId: input.createdByUserId,
      // Sync starts as soon as the sweep next runs.
      nextRunAt: new Date(),
      checkpoint: { phase: 'initial' },
    },
    include: sourceInclude,
  })
  return mapBoardSource(source)
}

export const updateBoardSource = async (
  prisma: PrismaClient,
  projectId: string,
  sourceId: string,
  input: {
    name?: string
    writeMode?: BoardSourceWriteMode
    syncWindowDays?: number
    connectionId?: string
    actorUserId: string
  },
): Promise<BoardSourceRecord | BoardSourceError> => {
  const existing = await prisma.boardSource.findFirst({
    where: { id: sourceId, projectId },
    select: { id: true, organizationId: true, provider: true },
  })
  if (!existing) return { error: 'SOURCE_NOT_FOUND' }

  if (input.connectionId) {
    const connection = await prisma.boardSourceConnection.findFirst({
      where: { id: input.connectionId, organizationId: existing.organizationId },
      select: { ownerUserId: true, provider: true },
    })
    if (!connection || connection.provider !== existing.provider) {
      return { error: 'CONNECTION_NOT_FOUND' }
    }
    // The same rule as attaching: re-pointing a source is the "connect as me"
    // remedy, so the caller must be the new connection's owner.
    if (connection.ownerUserId !== input.actorUserId) return { error: 'CONNECTION_NOT_OWNED' }
  }

  const source = await prisma.boardSource.update({
    where: { id: sourceId },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.writeMode !== undefined ? { writeMode: input.writeMode } : {}),
      ...(input.syncWindowDays !== undefined ? { syncWindowDays: input.syncWindowDays } : {}),
      ...(input.connectionId !== undefined
        ? {
            connectionId: input.connectionId,
            healthState: 'active' as const,
            healthReason: null,
            nextRunAt: new Date(),
          }
        : {}),
    },
    include: sourceInclude,
  })
  return mapBoardSource(source)
}

/**
 * Remove a source. Its tasks stay in the project as ordinary tasks and simply
 * stop updating — deleting somebody's work because an integration was removed
 * would be the wrong answer to "I no longer want this connected".
 */
export const deleteBoardSource = async (
  prisma: PrismaClient,
  projectId: string,
  sourceId: string,
): Promise<{ ok: true } | BoardSourceError> => {
  const result = await prisma.boardSource.deleteMany({ where: { id: sourceId, projectId } })
  return result.count > 0 ? { ok: true } : { error: 'SOURCE_NOT_FOUND' }
}
