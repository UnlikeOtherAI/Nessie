import { Prisma, type PrismaClient, type PlatformSkillRelease } from '@prisma/client'
import {
  catalogContentDigest, presentCatalogContentReview, requestCatalogContentReview,
  requireApprovedCatalogContentReview, requireCleanCatalogContentReview,
} from '@nessie/runtime'
import { CatalogSourceSchema, type AuthorizedActionContext, type CatalogContentSnapshot } from '@nessie/schemas'
import { PlatformSkillError, releaseDocuments } from './platform-skill-release.js'
import { validatePlatformSkillReferences } from './platform-skill-references.js'

type Db = PrismaClient | Prisma.TransactionClient
type Metadata = { slug: string; name: string; description: string; category: string;
  origin: string; source: unknown }
export const platformSkillSnapshot = (metadata: Metadata,
  documents: { path: string; body: string }[]): CatalogContentSnapshot => {
  let dependenciesComplete = true
  try { validatePlatformSkillReferences(documents) } catch { dependenciesComplete = false }
  return { format: 1, subjectKind: 'skill_bundle', metadata: { ...metadata }, documents, dependenciesComplete }
}
export const draftPlatformSkillSnapshot = async (db: Db, skillId: string) => {
  const skill = await db.platformSkill.findUnique({ where: { id: skillId }, include: { category: true } })
  if (!skill) throw new PlatformSkillError(404, 'Skill not found')
  const pages = await db.platformSkillPage.findMany({ where: { skillId, kind: 'document', status: { not: 'archived' } },
    include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } }, orderBy: { path: 'asc' } })
  const snapshot = platformSkillSnapshot({ slug: skill.slug, name: skill.name, description: skill.description,
    category: skill.category.name, origin: skill.origin, source: skill.source },
  pages.map(page => ({ path: page.path, body: page.versions[0]?.body ?? '' })))
  return { skill, pages, snapshot }
}

export const publishedPlatformSkillSnapshot = async (db: Db, slug: string, release: PlatformSkillRelease) => {
  const entries = Object.entries(releaseDocuments(release.documents))
  const versions = await db.platformSkillVersion.findMany({ where: { id: { in: entries.map(([,
    doc]) => doc.versionId) } } })
  if (versions.length !== entries.length) throw new PlatformSkillError(409, 'Skill evidence is incomplete')
  return platformSkillSnapshot({ slug, name: release.name, description: release.description,
    category: release.category, origin: release.origin, source: release.source },
  entries.map(([path, doc]) => ({ path, body: versions.find(version => version.id === doc.versionId)!.body })))
}

/** A clean check admits a version. So does a superuser's approval of exactly that version. */
export const requirePlatformSkillReview = (db: Db, approved: boolean,
  input: { subjectId: string; snapshot: CatalogContentSnapshot; reviewId?: string }) =>
  (approved ? requireApprovedCatalogContentReview : requireCleanCatalogContentReview)(db, input)

/** Legacy releases remain identifiable as unchecked. New releases must keep their exact evidence valid. */
export const assertPlatformSkillReleaseReview = async (db: Db, slug: string, release: PlatformSkillRelease) => {
  if (!release.reviewId) return
  await requirePlatformSkillReview(db, release.endorsed, { subjectId: release.skillId, reviewId: release.reviewId,
    snapshot: await publishedPlatformSkillSnapshot(db, slug, release) })
}

export const platformSkillSource = (source: unknown) => source == null ? null : CatalogSourceSchema.parse(source)

export const getPlatformSkillReview = async (prisma: Db, skillId: string) => {
  const { skill, snapshot, pages } = await draftPlatformSkillSnapshot(prisma, skillId)
  const digest = catalogContentDigest(snapshot)
  const review = await prisma.catalogContentReview.findFirst({ where: { subjectId: skillId,
    subjectKind: 'skill_bundle', digest },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  const live = skill.publishedReleaseId && await prisma.platformSkillRelease.findFirst({
    where: { id: skill.publishedReleaseId, skillId, revokedAt: null },
  })
  const pins = live ? releaseDocuments(live.documents) : {}
  const matches = !!live && pages.length === Object.keys(pins).length
    && pages.every(page => pins[page.path]?.versionId === page.versions[0]?.id)
    && live.endorsed === (skill.endorsedDigest === digest)
    && catalogContentDigest(platformSkillSnapshot({ slug: skill.slug, name: live.name, description: live.description,
      category: live.category, origin: live.origin, source: live.source }, snapshot.documents)) === digest
  return { digest, hasUnpublishedChanges: !matches, review: review ? presentCatalogContentReview(review) : null }
}

export const checkPlatformSkill = (prisma: PrismaClient, actor: AuthorizedActionContext, skillId: string,
  revision: number, recheck?: (tx: Prisma.TransactionClient) => Promise<void>) =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM platform_skills WHERE id = ${skillId}::uuid FOR UPDATE`)
    await recheck?.(tx)
    const { skill, snapshot } = await draftPlatformSkillSnapshot(tx, skillId)
    if (skill.revision !== revision) throw new PlatformSkillError(409, 'Someone changed this since you opened it')
    return requestCatalogContentReview(tx, actor, { subjectId: skillId, snapshot })
  })
