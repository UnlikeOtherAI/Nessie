import type { PrismaClient } from '@prisma/client'
import type { DisclosureViewer } from '@nessie/runtime'
import { preparePublishedBodyDisclosureRead, type PublishedBodyDisclosure } from './project-body-disclosure.js'
import { publishedPageProjection } from './published-page-projection.js'
import type { KnowledgePageRecord } from './types.js'

/** Only the reviewed derived body gets a project audience. Original rows and history stay untouched. */
export const releasedProjectBodyProjection = <T extends KnowledgePageRecord>(
  page: T, release: PublishedBodyDisclosure,
): T | null => {
  if (!page.publishedVersion || page.publishedVersionId !== release.versionId
    || page.projectId !== release.projectId) return null
  const version = { ...page.publishedVersion, projectBodyDisclosureId: release.id,
    basisScopes: [{ scopeType: 'project', scopeId: release.projectId }], disclosureSources: [],
    changeComment: null, bodyRef: null, attachmentId: null,
  }
  return publishedPageProjection({ ...page, publishedVersion: version })
}

export const releasedPublishedPage = async <T extends KnowledgePageRecord>(
  db: PrismaClient, page: T, viewer: DisclosureViewer,
): Promise<T | null> => {
  if (!page.publishedVersionId || page.kind !== 'document') return null
  const read = await preparePublishedBodyDisclosureRead(db, {
    organizationId: page.organizationId, versionId: page.publishedVersionId, viewer,
  })
  const release = await read(db)
  return release ? releasedProjectBodyProjection(page, release) : null
}

/** Validate grants before search SQL sees candidate bytes. No raw ancestor ever becomes a candidate. */
export const releasedSearchVersions = async (db: PrismaClient, input: {
  organizationId: string; disclosureViewer?: DisclosureViewer; projectId?: string; spaceId?: string
  spaceIds?: readonly string[]
}): Promise<Map<string, PublishedBodyDisclosure>> => {
  const viewer = input.disclosureViewer
  const released = new Map<string, PublishedBodyDisclosure>()
  if (!viewer || viewer.kind === 'denied' || viewer.kind === 'autonomous') return released
  const projectIds = viewer.scopes.filter(scope => scope.scopeType === 'project').map(scope => scope.scopeId)
  if (!projectIds.length) return released
  const candidates = await db.disclosureGrant.findMany({ where: {
    organizationId: input.organizationId, audienceKind: 'project', audienceId: { in: projectIds },
    revokedAt: null, teamId: viewer.teamId,
    OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    knowledgeVersion: { page: { ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.spaceId ? { spaceId: input.spaceId } : {}),
      ...(input.spaceIds ? { AND: [{ spaceId: { in: [...input.spaceIds] } }] } : {}) } },
  }, select: { knowledgeVersionId: true } })
  for (const candidate of candidates) {
    if (!candidate.knowledgeVersionId) continue
    const read = await preparePublishedBodyDisclosureRead(db, {
      organizationId: input.organizationId, versionId: candidate.knowledgeVersionId, viewer,
    })
    const release = await read(db)
    if (release) released.set(release.versionId, release)
  }
  return released
}
