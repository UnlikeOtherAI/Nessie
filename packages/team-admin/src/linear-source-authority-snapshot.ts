import type { Prisma, PrismaClient } from '@prisma/client'
import { projectOwningTeamId } from '@nessie/db'
import { parseLinearBoardConfig } from '@nessie/schemas'
import { readLinearSourceAuthority } from './linear-source-authority.js'
import type { BoardSourceAuthorityDeps, PreparedBoardSourceAuthority } from './board-source-authority.js'

const sourcePin = (source: Prisma.BoardSourceGetPayload<object>) => JSON.stringify({ id: source.id,
  organizationId: source.organizationId, projectId: source.projectId, boardId: source.boardId,
  connectionId: source.connectionId, provider: source.provider, containerKey: source.containerKey,
  container: source.container, config: source.linearBoardConfig, mapping: source.stateMapping,
  fields: source.fieldMappings, writeMode: source.writeMode, healthState: source.healthState })

export type LinearSourceAuthoritySnapshot = Awaited<ReturnType<typeof readLinearSourceAuthority>> & {
  sourceId: string; pin: string; checkedAt: number; externalOrgId: string | null
}

/** One operation keeps one original epoch and absolute receipt deadline across contention retries. */
export const createLinearSourceAuthorityReader = (
  prisma: PrismaClient, sourceId: string, allowUnmanaged = false,
  deps: BoardSourceAuthorityDeps & { originalAuthority?: PreparedBoardSourceAuthority | null } = {},
) => {
  let original = deps.originalAuthority
  let people: Set<string> | undefined
  return async (): Promise<LinearSourceAuthoritySnapshot | null> => {
    const before = await prisma.boardSource.findUnique({ where: { id: sourceId } })
    if (!before || !allowUnmanaged && !parseLinearBoardConfig(before.linearBoardConfig)) return null
    const organization = await prisma.organization.findUniqueOrThrow({ where: { id: before.organizationId },
      select: { externalOrgId: true } })
    const authority = await readLinearSourceAuthority(prisma, sourceId,
      { originalAuthority: original, ...(people ? { liveUserIds: new Set(people) } : {}) }, deps)
    original = authority.originalAuthority
    people = new Set(authority.liveUserIds)
    const after = await prisma.boardSource.findUniqueOrThrow({ where: { id: sourceId } })
    if (sourcePin(after) !== sourcePin(before)) throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
    return { ...authority, liveUserIds: new Set(people), sourceId, pin: sourcePin(after), checkedAt: Date.now(),
      externalOrgId: organization.externalOrgId }
  }
}

/** Same original receipt under canonical product locks; no HTTP or mutable account-link reconstruction. */
export const assertLinearSourceAuthoritySnapshot = async (
  tx: Prisma.TransactionClient, source: Prisma.BoardSourceGetPayload<object>, snapshot: LinearSourceAuthoritySnapshot,
): Promise<void> => {
  if (snapshot.sourceId !== source.id || snapshot.pin !== sourcePin(source)
    || Date.now() - snapshot.checkedAt > 1_000) throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
  const live = await readLinearSourceAuthority(tx, source.id,
    { liveUserIds: new Set(snapshot.liveUserIds), originalAuthority: snapshot.originalAuthority })
  if (live.viewer.userId !== snapshot.viewer.userId || live.viewer.teamId !== snapshot.viewer.teamId
    || live.viewer.isOrganizationAdmin !== snapshot.viewer.isOrganizationAdmin
    || await projectOwningTeamId(tx, source.projectId) !== snapshot.viewer.teamId) {
    throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  }
}
