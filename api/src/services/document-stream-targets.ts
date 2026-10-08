import type { PrismaClient } from '@prisma/client'
import {
  loadSpaceViewer,
  readableKnowledgePageVersionsWhere,
  readableKnowledgeSpaceWhere,
} from '@nessie/knowledge'
import { resolveDisclosureViewer, resolveLiveEntitlements, type DisclosureViewerAuthority } from '@nessie/runtime'
import type { DocumentStreamTarget } from '@nessie/schemas'

type TargetRow = {
  overrideParentPageId: string | null
  overrideSpaceId: string | null
  parentPageId: string | null
  spaceId: string | null
}

export type TargetNames = {
  pageSpaces: Map<string, string>
  pageTitles: Map<string, string>
  spaceNames: Map<string, string>
}

// The user's authorized override pair wins; never mix it with model arguments.
const effectiveTarget = (row: TargetRow) => row.overrideSpaceId
  ? { parentPageId: row.overrideParentPageId, spaceId: row.overrideSpaceId }
  : { parentPageId: row.parentPageId, spaceId: row.spaceId }

/** Current canonical document authority also governs legacy persisted guesses. */
export const resolveTargetNames = async (
  prisma: PrismaClient,
  organizationId: string,
  userId: string,
  rows: TargetRow[],
  authority?: DisclosureViewerAuthority,
): Promise<TargetNames> => {
  const targets = rows.map(effectiveTarget)
  const spaceIds = [...new Set(targets.flatMap(target => target.spaceId ? [target.spaceId] : []))]
  const pageIds = [...new Set(targets.flatMap(target => target.parentPageId ? [target.parentPageId] : []))]
  const empty: TargetNames = { pageSpaces: new Map(), pageTitles: new Map(), spaceNames: new Map() }
  if (spaceIds.length === 0) return empty
  const liveEntitlements = authority?.liveEntitlements ?? await resolveLiveEntitlements(prisma, {
    allowStoredIdentity: authority?.allowStoredUoaIdentity,
    organizationId, uoaIdentity: authority?.uoaIdentity, userId,
  })
  const scopedAuthority = { ...authority, liveEntitlements, teamId: authority?.teamId ?? null }
  const viewer = await loadSpaceViewer(prisma, organizationId, { actorType: 'user', actorId: userId }, {
    liveEntitlements, teamId: scopedAuthority.teamId,
  })
  const spaceWhere = readableKnowledgeSpaceWhere(organizationId, viewer)
  const spaces = await prisma.knowledgeSpace.findMany({
    select: { id: true, name: true },
    where: { AND: [{ id: { in: spaceIds }, organizationId }, ...(spaceWhere ? [spaceWhere] : [])] },
  })
  const disclosureViewer = await resolveDisclosureViewer(prisma, organizationId, userId, scopedAuthority)
  const pages = pageIds.length > 0 && spaces.length > 0
    ? await prisma.knowledgePage.findMany({
        select: { id: true, spaceId: true, title: true },
        where: {
          id: { in: pageIds }, organizationId, deletedAt: null,
          spaceId: { in: spaces.map(space => space.id) },
          ...readableKnowledgePageVersionsWhere(disclosureViewer),
        },
      })
    : []
  return {
    pageSpaces: new Map(pages.map(page => [page.id, page.spaceId])),
    pageTitles: new Map(pages.map(page => [page.id, page.title])),
    spaceNames: new Map(spaces.map(space => [space.id, space.name])),
  }
}

export const toTarget = (row: TargetRow, names: TargetNames): DocumentStreamTarget => {
  const target = effectiveTarget(row)
  const spaceId = target.spaceId && names.spaceNames.has(target.spaceId) ? target.spaceId : null
  const parentPageId = spaceId && target.parentPageId && names.pageSpaces.get(target.parentPageId) === spaceId
    ? target.parentPageId : null
  return {
    parentPageId, parentTitle: parentPageId ? names.pageTitles.get(parentPageId) ?? null : null,
    spaceId, spaceName: spaceId ? names.spaceNames.get(spaceId) ?? null : null,
  }
}
