import { Prisma, type PrismaClient, type PlatformSkillRelease } from '@prisma/client'
import {
  catalogContentDigest, presentCatalogContentReview, requestCatalogContentReview, requireCleanCatalogContentReview,
} from '@nessie/runtime'
import { CatalogSourceSchema, type AuthorizedActionContext, type CatalogContentSnapshot } from '@nessie/schemas'
import { PlatformSkillError, parsePlatformSkillVersions, releaseDocuments } from './platform-skill-read.js'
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
  const pages = await db.platformSkillPage.findMany({
    where: { skillId, kind: 'document', status: { not: 'archived' } },
    orderBy: { path: 'asc' },
  })
  const snapshot = platformSkillSnapshot({ slug: skill.slug, name: skill.name, description: skill.description,
    category: skill.category.name, origin: skill.origin, source: skill.source },
  pages.map(page => ({ path: page.path, body: parsePlatformSkillVersions(page.versions, page.id)[0]?.body ?? '' })))
  return { skill, pages, snapshot }
}

export const publishedPlatformSkillSnapshot = async (db: Db, slug: string, release: PlatformSkillRelease) => {
  const entries = Object.entries(releaseDocuments(release.documents))
  const pageIds = [...new Set(entries.map(([, doc]) => doc.pageId))]
  const pages = pageIds.length > 0
    ? await db.platformSkillPage.findMany({ where: { id: { in: pageIds } }, select: { id: true, versions: true } })
    : []
  const versionById = new Map<string, string>()
  for (const page of pages) {
    for (const version of parsePlatformSkillVersions(page.versions, page.id)) {
      versionById.set(version.id, version.body)
    }
  }
  if (entries.some(([, doc]) => !versionById.has(doc.versionId))) {
    throw new PlatformSkillError(409, 'Skill evidence is incomplete')
  }
  return platformSkillSnapshot({ slug, name: release.name, description: release.description,
    category: release.category, origin: release.origin, source: release.source },
  entries.map(([path, doc]) => ({ path, body: versionById.get(doc.versionId)! })))
}

/** Legacy releases remain identifiable as unchecked. New releases must keep their exact evidence valid. */
export const assertPlatformSkillReleaseReview = async (db: Db, slug: string, release: PlatformSkillRelease) => {
  if (!release.reviewId) return
  await requireCleanCatalogContentReview(db, { subjectId: release.skillId, reviewId: release.reviewId,
    snapshot: await publishedPlatformSkillSnapshot(db, slug, release) })
}

export const platformSkillSource = (source: unknown) => source == null ? null : CatalogSourceSchema.parse(source)

export const getPlatformSkillReview = async (prisma: Db, skillId: string) => {
  const { snapshot } = await draftPlatformSkillSnapshot(prisma, skillId)
  const digest = catalogContentDigest(snapshot)
  const review = await prisma.catalogContentReview.findFirst({ where: { subjectId: skillId,
    subjectKind: 'skill_bundle', digest },
    orderBy: { createdAt: 'desc' } })
  return { digest, review: review ? presentCatalogContentReview(review) : null }
}

export const checkPlatformSkill = (prisma: PrismaClient, actor: AuthorizedActionContext, skillId: string,
  revision: number) =>
  prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM platform_skills WHERE id = ${skillId}::uuid FOR UPDATE`)
    const { skill, snapshot } = await draftPlatformSkillSnapshot(tx, skillId)
    if (skill.revision !== revision) throw new PlatformSkillError(409, 'Someone changed this since you opened it')
    return requestCatalogContentReview(tx, actor, { subjectId: skillId, snapshot })
  })
