import type { Prisma, PrismaClient, PlatformSkill, PlatformSkillCategory, PlatformSkillPage } from '@prisma/client'
import { createHash } from 'node:crypto'
import { ReadPlatformSkillSchema, PlatformSkillPageSchema, PlatformSkillSchema,
  PlatformSkillVersionSchema, type PublishedSkillSummary } from '@nessie/schemas'
import { assertBundlePath, sliceDocumentRevision } from './document-primitives.js'
import { platformSkillReferences } from './platform-skill-references.js'
import { assertPlatformSkillReleaseReview, getPlatformSkillReview, platformSkillSource } from './platform-skill-review.js'
import { platformSkillCatalogueDiscovery, platformSkillCatalogueMetadataHash,
  type PlatformSkillCataloguePage } from './platform-skill-catalogue.js'

export class PlatformSkillError extends Error {
  constructor(public readonly status: number, message: string) { super(message) }
}

export type PlatformReleaseDocument = { pageId: string; versionId: string }
const releaseClassification = (release: { origin: string; endorsed: boolean; reviewId: string | null }) =>
  release.origin === 'nessie' ? 'nessie_made' as const : release.endorsed ? 'nessie_approved' as const
    : release.reviewId ? 'checked' as const : 'public_unverified' as const
export const releaseDocuments = (value: unknown): Record<string, PlatformReleaseDocument> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PlatformSkillError(409,
    'Invalid skill release')
  const result: Record<string, PlatformReleaseDocument> = Object.create(null) as Record<string, PlatformReleaseDocument>
  for (const [path, doc] of Object.entries(value)) {
    assertBundlePath(path)
    if (!doc || typeof doc !== 'object' || !('pageId' in doc) || !('versionId' in doc)
      || typeof doc.pageId !== 'string' || typeof doc.versionId !== 'string') {
      throw new PlatformSkillError(409, 'Invalid skill release document')
    }
    result[path] = { pageId: doc.pageId, versionId: doc.versionId }
  }
  return result
}

export const platformSkillRecord = (row: PlatformSkill & { category: PlatformSkillCategory }) =>
  PlatformSkillSchema.parse({
  id: row.id, slug: row.slug, name: row.name, description: row.description,
  categoryId: row.categoryId, category: row.category.name, source: platformSkillSource(row.source),
  origin: row.origin, defaultLoadMode: row.defaultLoadMode, revision: row.revision,
  publishedReleaseId: row.publishedReleaseId,
  currentDigest: null, latestReview: null, endorsed: false,
  createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
})

export const platformSkillDetailRecord = async (db: PrismaClient | Prisma.TransactionClient,
  row: PlatformSkill & { category: PlatformSkillCategory }) => {
  const { digest, review } = await getPlatformSkillReview(db, row.id)
  return { ...platformSkillRecord(row), currentDigest: digest, latestReview: review,
    endorsed: row.endorsedDigest === digest }
}
export type PlatformSkillVersionRow = {
  id: string
  pageId: string
  versionNumber: number
  body: string
  authorId: string
  authorType: string
  changeComment: string | null
  createdAt: Date
}

export const parsePlatformSkillVersions = (
  value: unknown,
  fallbackPageId = '',
): PlatformSkillVersionRow[] => {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      id: String(item.id),
      pageId: typeof item.pageId === 'string' ? item.pageId : fallbackPageId,
      versionNumber: typeof item.versionNumber === 'number' ? item.versionNumber : 1,
      body: String(item.body ?? ''),
      authorId: String(item.authorId ?? ''),
      authorType: typeof item.authorType === 'string' ? item.authorType : 'user',
      changeComment: typeof item.changeComment === 'string' ? item.changeComment : null,
      createdAt: typeof item.createdAt === 'string' ? new Date(item.createdAt) : new Date(0),
    }))
    .sort((a, b) => b.versionNumber - a.versionNumber)
}

export const serializePlatformSkillVersions = (
  versions: readonly PlatformSkillVersionRow[],
): Prisma.InputJsonValue =>
  [...versions]
    .sort((a, b) => a.versionNumber - b.versionNumber)
    .map((v) => ({
      id: v.id,
      pageId: v.pageId,
      versionNumber: v.versionNumber,
      body: v.body,
      authorId: v.authorId,
      authorType: v.authorType,
      changeComment: v.changeComment,
      createdAt: v.createdAt.toISOString(),
    })) as unknown as Prisma.InputJsonValue

export const platformVersionRecord = (row: PlatformSkillVersionRow) => PlatformSkillVersionSchema.parse({
  ...row, createdAt: row.createdAt.toISOString(),
})
export const platformPageRecord = (
  row: Omit<PlatformSkillPage, 'versions'> & { versions: unknown },
  includeVersions = true,
) => {
  const versions = includeVersions ? parsePlatformSkillVersions(row.versions, row.id) : []
  const latest = versions[0] ?? null
  const published = row.publishedVersionId
    ? versions.find((version) => version.id === row.publishedVersionId) ?? null
    : null
  return PlatformSkillPageSchema.parse({
    ...row,
    latestVersion: latest ? platformVersionRecord(latest) : null,
    publishedVersion: published ? platformVersionRecord(published) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

export type PlatformSkillListInput = { cursor?: string; limit: number; category?: string; categoryId?: string;
  query?: string; status?: 'draft' | 'published'; allowedIds?: readonly string[];
  releasesBySkill?: Readonly<Record<string, string>> }
type PlatformSkillManagementPage = { data: Awaited<ReturnType<typeof platformSkillDetailRecord>>[];
  meta: { hasMore: boolean; prevCursor: null; nextCursor: string | null } }

export function listPlatformSkills(prisma: PrismaClient, input: PlatformSkillListInput,
  publishedOnly: true): Promise<PlatformSkillCataloguePage>
export function listPlatformSkills(prisma: PrismaClient, input: PlatformSkillListInput,
  publishedOnly?: false): Promise<PlatformSkillManagementPage>
export async function listPlatformSkills(
  prisma: PrismaClient, input: PlatformSkillListInput, publishedOnly = false,
): Promise<PlatformSkillCataloguePage | PlatformSkillManagementPage> {
  const historicalCategory = input.category && !input.categoryId
    ? await prisma.platformSkillCategory.findFirst({ where: { aliases: { has: input.category } }, select: { id: true } }) : null
  const rows = await prisma.platformSkill.findMany({
    where: { ...(input.cursor ? { id: { gt: input.cursor } } : {}),
      ...(publishedOnly || input.status === 'published' ? { publishedReleaseId: { not: null } }
        : input.status === 'draft' ? { publishedReleaseId: null } : {}),
      ...(input.categoryId || historicalCategory ? { categoryId: input.categoryId ?? historicalCategory!.id }
        : input.category ? { category: { name: input.category } } : {}),
      AND: [...(input.allowedIds ? [{ id: { in: [...input.allowedIds] } }] : []),
        ...(publishedOnly && input.releasesBySkill ? [{ id: { in: Object.keys(input.releasesBySkill) } }] : [])],
      ...(input.query && !publishedOnly ? { OR: [{ name: { contains: input.query, mode: 'insensitive' } },
        { description: { contains: input.query, mode: 'insensitive' } }] } : {}),
    }, include: { category: true }, orderBy: { id: 'asc' }, take: input.limit + 1,
  })
  const page = rows.slice(0, input.limit)
  const meta = { hasMore: rows.length > input.limit, prevCursor: null,
    nextCursor: rows.length > input.limit ? page.at(-1)!.id : null }
  if (!publishedOnly) return { data: await Promise.all(page.map(row => platformSkillDetailRecord(prisma, row))), meta }
  const data = (await Promise.all(page.map(async (skill): Promise<PublishedSkillSummary | null> => {
    const releaseId = input.releasesBySkill ? input.releasesBySkill[skill.id] : skill.publishedReleaseId
    if (!releaseId) return null
    const release = await prisma.platformSkillRelease.findFirst({
      where: { id: releaseId, skillId: skill.id, revokedAt: null },
    })
    if (!release) return null
    // Explicit search is literal; only the exact readable release participates. Relevance belongs to the model.
    if (input.query && !`${release.name}\n${release.description}`.toLowerCase()
      .includes(input.query.toLowerCase())) return null
    try { await assertPlatformSkillReleaseReview(prisma, skill.slug, release) } catch { return null }
    return { id: skill.id, slug: skill.slug, name: release.name,
      description: release.description, categoryId: skill.categoryId, category: release.category, releaseId: release.id,
      classification: releaseClassification(release),
      source: platformSkillSource(release.source),
        defaultLoadMode: skill.defaultLoadMode as 'available' | 'always' | null }
  }))).filter((row) => row !== null)
  return { data, meta: { ...meta, discovery: platformSkillCatalogueDiscovery({ ...input,
    returned: data.length, scanned: page.length, hasMore: meta.hasMore }) } }
}

/** Metadata exposure is a release receipt, never evidence of reading or applying a document body. */
export const authorizePublishedPlatformSkillMetadata = async (
  prisma: PrismaClient | Prisma.TransactionClient, source: { id: string; version: string; hash: string },
): Promise<void> => {
  const skill = await prisma.platformSkill.findUnique({ where: { id: source.id } })
  const release = skill?.publishedReleaseId && await prisma.platformSkillRelease.findFirst({
    where: { id: source.version, skillId: skill.id, revokedAt: null },
  })
  if (!skill || !release || platformSkillCatalogueMetadataHash({ id: skill.id, slug: skill.slug,
    name: release.name, description: release.description, category: release.category,
    releaseId: release.id }) !== source.hash) {
    throw new PlatformSkillError(403, 'An admitted platform skill metadata release was revoked or changed')
  }
  await assertPlatformSkillReleaseReview(prisma, skill.slug, release)
}

/** No content cache: publication, deletion and revocation are rechecked for every chunk. */
export const readPublishedPlatformSkill = async (prisma: PrismaClient, raw: unknown) => {
  const input = ReadPlatformSkillSchema.parse(raw)
  const path = assertBundlePath(input.path)
  return prisma.$transaction(async (tx) => {
    const skill = await tx.platformSkill.findUnique({ where: { id: input.skillId } })
    if (!skill?.publishedReleaseId) throw new PlatformSkillError(404, 'Published skill not found')
    const release = await tx.platformSkillRelease.findFirst({
      where: { id: input.releaseId ?? skill.publishedReleaseId, skillId: skill.id, revokedAt: null },
    })
    if (!release) throw new PlatformSkillError(404, 'Skill revision was revoked or is unavailable')
    await assertPlatformSkillReleaseReview(tx, skill.slug, release)
    const documents = releaseDocuments(release.documents)
    const doc = documents[path]
    if (!doc || (input.versionId && input.versionId !== doc.versionId)) {
      throw new PlatformSkillError(404, 'Published reference revision not found in this skill')
    }
    const page = await tx.platformSkillPage.findFirst({
      where: { id: doc.pageId, skillId: skill.id, kind: 'document', status: { not: 'archived' } },
      select: { id: true, versions: true },
    })
    if (!page) throw new PlatformSkillError(404, 'Skill reference was withdrawn')
    const version = parsePlatformSkillVersions(page.versions, page.id).find((v) => v.id === doc.versionId)
    if (!version) throw new PlatformSkillError(404, 'Published document revision not found')
    return { skillId: skill.id, name: release.name, releaseId: release.id, path,
      source: platformSkillSource(release.source), classification: releaseClassification(release),
      versionId: version.id, versionNumber: version.versionNumber,
      contentHash: createHash('sha256').update(version.body).digest('hex'),
      references: platformSkillReferences({ path, body: version.body }), ...sliceDocumentRevision(version.body, input) }
  })
}

/** Durable context receipts remain admitted only while their exact release is live. */
export const authorizePublishedPlatformSkillVersion = async (
  prisma: PrismaClient | Prisma.TransactionClient, source: { id: string; version: string; hash: string },
): Promise<void> => {
  const release = await prisma.platformSkillRelease.findFirst({
    where: { id: source.version, revokedAt: null },
    include: { skill: true },
  })
  const doc = release
    ? Object.values(releaseDocuments(release.documents)).find((entry) => entry.versionId === source.id)
    : undefined
  const page = release && doc
    ? await prisma.platformSkillPage.findFirst({
      where: { id: doc.pageId, skillId: release.skillId, status: { not: 'archived' } },
      select: { id: true, versions: true },
    })
    : null
  const row = page ? parsePlatformSkillVersions(page.versions, page.id).find((v) => v.id === source.id) : null
  if (!release || !release.skill.publishedReleaseId || !page || !row
    || createHash('sha256').update(row.body).digest('hex') !== source.hash) {
    throw new PlatformSkillError(403, 'An admitted platform skill revision was revoked')
  }
  await assertPlatformSkillReleaseReview(prisma, release.skill.slug, release)
}
