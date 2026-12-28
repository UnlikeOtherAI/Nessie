import { Prisma, type PrismaClient } from '@prisma/client'
import type {
  CreatePlatformSkillSchema, CreatePlatformSkillPageSchema, UpdatePlatformSkillSchema,
  UpdatePlatformSkillPageSchema,
} from '@nessie/schemas'
import { assertBundlePath, assertDocumentFilename, assertFolderHasNoContent } from './document-primitives.js'
import { platformSkillReferences, validatePlatformSkillReferences } from './platform-skill-references.js'
import { PlatformSkillError } from './platform-skill-release.js'
import { platformPageRecord, platformSkillRecord,
  platformSkillDetailRecord } from './platform-skill-read.js'
import { resolvePlatformSkillCategory } from './platform-skill-categories.js'
import { draftPlatformSkillSnapshot, requirePlatformSkillReview } from './platform-skill-review.js'
import { catalogContentDigest } from '@nessie/runtime'
import { savePlatformSkillDraft } from './platform-skill-draft.js'

type Tx = Prisma.TransactionClient
type SkillInput = ReturnType<typeof CreatePlatformSkillSchema.parse>
type PageInput = ReturnType<typeof CreatePlatformSkillPageSchema.parse>
type PageUpdate = ReturnType<typeof UpdatePlatformSkillPageSchema.parse>

const audit = async (tx: Tx, actorId: string, skillId: string, action: string, pageId?: string) => {
  await tx.platformSkillAudit.create({ data: { actorId, skillId, action, pageId } })
}

const assertOperator = async (tx: Tx, actorId: string) => {
  const [user] = await tx.$queryRaw<{ allowed: boolean }[]>`SELECT super_admin AS allowed
    FROM users WHERE id = ${actorId}::uuid FOR SHARE`
  if (!user?.allowed) throw new PlatformSkillError(403, 'Platform superuser access required')
}

/** Serialize a whole bundle, so publication cannot interleave with saves or tree edits. */
const lockSkill = async (tx: Tx, skillId: string) => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM platform_skills WHERE id = ${skillId}::uuid FOR UPDATE`)
  const skill = await tx.platformSkill.findUnique({ where: { id: skillId }, include: { category: true } })
  if (!skill) throw new PlatformSkillError(404, 'Skill not found')
  return skill
}
const expectRevision = (actual: number, expected: number) => {
  if (actual !== expected) throw new PlatformSkillError(409, 'This document changed. Refresh before saving.')
}
const pageRow = async (tx: Tx, skillId: string, pageId: string) => {
  const page = await tx.platformSkillPage.findFirst({ where: { id: pageId, skillId },
    include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } } })
  if (!page) throw new PlatformSkillError(404, 'Skill document not found')
  return page
}
const parentPath = async (tx: Tx, skillId: string, parentPageId?: string | null): Promise<string> => {
  if (!parentPageId) return ''
  const parent = await tx.platformSkillPage.findFirst({
    where: { id: parentPageId, skillId, kind: 'folder', status: { not: 'archived' } }, select: { path: true },
  })
  if (!parent) throw new PlatformSkillError(409, 'Parent must be an active folder in this skill')
  if (parent.path.split('/').length >= 8) throw new PlatformSkillError(409, 'Folder nesting exceeds eight levels')
  return `${parent.path}/`
}

export const createPlatformSkill = async (prisma: PrismaClient, actorId: string, input: SkillInput) =>
  prisma.$transaction(async (tx) => {
    await assertOperator(tx, actorId)
    const category = await resolvePlatformSkillCategory(tx, input)
    const skill = await tx.platformSkill.create({ data: { slug: input.slug, name: input.name,
      description: input.description, categoryId: category.id, origin: input.origin,
      ...(input.source !== undefined ? { source: input.source ?? Prisma.DbNull } : {}),
    }, include: { category: true } })
    await audit(tx, actorId, skill.id, 'skill.created')
    return platformSkillRecord(skill)
  })

export const updatePlatformSkill = async (
  prisma: PrismaClient, actorId: string, skillId: string, input: ReturnType<typeof UpdatePlatformSkillSchema.parse>,
) => prisma.$transaction(async (tx) => {
  await assertOperator(tx, actorId)
  const skill = await lockSkill(tx, skillId)
  expectRevision(skill.revision, input.revision)
  const updated = await tx.platformSkill.update({ where: { id: skillId }, data: {
    name: input.name, description: input.description, origin: input.origin,
    ...(input.source !== undefined ? { source: input.source ?? Prisma.DbNull } : {}),
    ...(input.categoryId || input.category ? { categoryId: (await resolvePlatformSkillCategory(tx, input)).id } : {}),
    revision: { increment: 1 },
  }, include: { category: true } })
  if (input.endorsed !== undefined) {
    const digest = input.endorsed
      ? catalogContentDigest((await draftPlatformSkillSnapshot(tx, skillId)).snapshot) : null
    updated.endorsedDigest = digest
    await tx.platformSkill.update({ where: { id: skillId }, data: { endorsedDigest: digest } })
  }
  await audit(tx, actorId, skillId, 'skill.updated')
  return platformSkillDetailRecord(tx, updated)
})

export const createPlatformSkillPage = async (
  prisma: PrismaClient, actorId: string, skillId: string, input: PageInput,
) => prisma.$transaction(async (tx) => {
  await assertOperator(tx, actorId)
  await lockSkill(tx, skillId)
  assertFolderHasNoContent(input.kind, input)
  assertDocumentFilename(input.title)
  if (input.kind === 'document' && !input.title.endsWith('.md')) throw new PlatformSkillError(400,
    'Skill documents use .md filenames')
  if (await tx.platformSkillPage.count({ where: { skillId } }) >= 200) {
    throw new PlatformSkillError(409, 'A skill bundle supports at most 200 pages')
  }
  const path = assertBundlePath(`${await parentPath(tx, skillId, input.parentPageId)}${input.title}`)
  if (input.body !== undefined) platformSkillReferences({ path, body: input.body })
  const page = await tx.platformSkillPage.create({ data: {
    skillId, parentPageId: input.parentPageId, kind: input.kind, title: input.title, path,
    status: input.kind === 'folder' ? 'published' : 'draft',
    ...(input.kind === 'document' ? { versions: { create: { body: input.body ?? '',
      versionNumber: 1, activeDraft: true, authorId: actorId, changeComment: input.changeComment } } } : {}),
  }, include: { versions: true } })
  await tx.platformSkill.update({ where: { id: skillId }, data: { revision: { increment: 1 } } })
  await audit(tx, actorId, skillId, 'page.created', page.id)
  return platformPageRecord(page)
})

const updatePageInTransaction = async (
  tx: Tx, actorId: string, skillId: string, pageId: string, input: PageUpdate, restore = false,
) => {
  const page = await pageRow(tx, skillId, pageId)
  expectRevision(page.revision, input.revision)
  assertFolderHasNoContent(page.kind, input)
  const title = input.title ? assertDocumentFilename(input.title) : page.title
  if (page.kind === 'document' && !title.endsWith('.md')) throw new PlatformSkillError(400,
    'Skill documents use .md filenames')
  const parentPageId = input.parentPageId === undefined ? page.parentPageId : input.parentPageId
  const path = assertBundlePath(`${await parentPath(tx, skillId, parentPageId)}${title}`)
  if (input.body !== undefined) platformSkillReferences({ path, body: input.body })
  if (path.startsWith(`${page.path}/`)) throw new PlatformSkillError(409, 'A folder cannot contain itself')
  if (page.kind === 'folder' && (input.title !== undefined || input.parentPageId !== undefined)) {
    const descendants = await tx.platformSkillPage.findMany({
      where: { skillId, path: { startsWith: `${page.path}/` } }, select: { id: true, path: true },
    })
    for (const child of descendants) {
      const childPath = assertBundlePath(`${path}${child.path.slice(page.path.length)}`)
      if (childPath.split('/').length > 8) throw new PlatformSkillError(409, 'Folder nesting exceeds eight levels')
      await tx.platformSkillPage.update({ where: { id: child.id },
        data: { path: childPath, revision: { increment: 1 } } })
    }
  }
  if (input.status === 'archived' && page.kind === 'folder') {
    await tx.platformSkillPage.updateMany({ where: { skillId, path: { startsWith: `${path}/` } },
      data: { status: 'archived', revision: { increment: 1 } } })
  }
  if (input.body !== undefined && page.kind === 'document') {
    if (!restore && input.body === page.versions[0]?.body && title === page.title && parentPageId === page.parentPageId
      && (input.status ?? page.status) === page.status) return platformPageRecord(page)
    await savePlatformSkillDraft(tx, page, actorId, input.body, input.changeComment, restore)
  }
  const updated = await tx.platformSkillPage.update({ where: { id: pageId }, data: {
    title, path, parentPageId, status: input.status ?? page.status, revision: { increment: 1 },
  }, include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } } })
  await tx.platformSkill.update({ where: { id: skillId }, data: { revision: { increment: 1 } } })
  await audit(tx, actorId, skillId, 'page.updated', pageId)
  return platformPageRecord(updated)
}

export const updatePlatformSkillPage = async (
  prisma: PrismaClient, actorId: string, skillId: string, pageId: string, input: PageUpdate,
  admission?: { revision: number; recheck: (tx: Tx) => Promise<void> },
) => prisma.$transaction(async (tx) => {
  const skill = await lockSkill(tx, skillId)
  if (admission) {
    await admission.recheck(tx)
    expectRevision(skill.revision, admission.revision)
  }
  await assertOperator(tx, actorId)
  return updatePageInTransaction(tx, actorId, skillId, pageId, input)
})

export const restorePlatformSkillVersion = async (
  prisma: PrismaClient, actorId: string, skillId: string, pageId: string, versionId: string, revision: number,
) => prisma.$transaction(async (tx) => {
  await assertOperator(tx, actorId)
  await lockSkill(tx, skillId)
  const version = await tx.platformSkillVersion.findFirst({ where: { id: versionId, pageId, page: { skillId } } })
  if (!version) throw new PlatformSkillError(404, 'Skill document version not found')
  return updatePageInTransaction(tx, actorId, skillId, pageId,
    { revision, body: version.body, changeComment: `Restored version ${version.versionNumber}` }, true)
})

type ReviewedPublication = {
  digest: string; reviewId: string; publishedReleaseId: string | null
  recheck: (tx: Tx) => Promise<void>
}

async function publication(tx: Tx, actorId: string, skillId: string, revision: number,
  decision?: ReviewedPublication) {
  // Category moves lock the category before its skills. Follow that order
  // and reject a move that committed between the lookup and either lock.
  const initial = await tx.platformSkill.findUnique({ where: { id: skillId }, select: { categoryId: true } })
  if (!initial) throw new PlatformSkillError(404, 'Skill not found')
  await tx.$queryRaw`SELECT id FROM platform_skill_categories WHERE id = ${initial.categoryId}::uuid FOR SHARE`
  const skill = await lockSkill(tx, skillId)
  if (initial.categoryId !== skill.categoryId || skill.category.archivedAt) {
    throw new PlatformSkillError(409, 'The skill category changed. Read this skill again.')
  }
  await decision?.recheck(tx)
  await assertOperator(tx, actorId)
  if (decision && decision.publishedReleaseId !== skill.publishedReleaseId) {
    throw new PlatformSkillError(409, 'The published release changed. Read this skill again.')
  }
  expectRevision(skill.revision, revision)
  const pages = await tx.platformSkillPage.findMany({
    where: { skillId, kind: 'document', status: { not: 'archived' } },
    include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } } })
  if (!pages.some((page) => page.path === 'SKILL.md' && page.versions[0]?.body.trim())) {
    throw new PlatformSkillError(409, 'A skill requires a nonempty root SKILL.md before publication')
  }
  validatePlatformSkillReferences(pages.map((page) => ({ path: page.path, body: page.versions[0]!.body })))
  const { snapshot } = await draftPlatformSkillSnapshot(tx, skillId)
  const digest = catalogContentDigest(snapshot)
  const endorsed = skill.endorsedDigest === digest
  // A paired editor cannot approve a failed or unavailable check. The person
  // must choose the current clean review of the entire locked bundle.
  if (decision) {
    const latest = await tx.catalogContentReview.findFirst({ where: { subjectId: skillId,
      subjectKind: 'skill_bundle', digest }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
    if (digest !== decision.digest || latest?.id !== decision.reviewId || latest.state !== 'clean'
      || !latest.completedAt || await tx.catalogContentReview.count({ where: { subjectId: skillId,
        subjectKind: 'skill_bundle', digest, state: { in: ['blocked', 'oversized'] } } })) {
      throw new PlatformSkillError(409, 'Read the current skill and its completed clean check before publishing.')
    }
  }
  const review = await requirePlatformSkillReview(tx, !decision && endorsed, {
    subjectId: skillId, snapshot, reviewId: decision?.reviewId,
  })
  return { skill, pages, snapshot, review, endorsed }
}

/** A request checks the same locked bundle as a release, without changing it. */
export async function reviewPlatformSkillPublication(tx: Tx, actorId: string, skillId: string, revision: number,
  decision: ReviewedPublication) {
  const { skill } = await publication(tx, actorId, skillId, revision, decision)
  return { slug: skill.slug }
}

async function releaseInTransaction(tx: Tx, actorId: string, skillId: string, revision: number,
  decision?: ReviewedPublication) {
  const { skill, pages, snapshot, review, endorsed } = await publication(tx, actorId, skillId, revision, decision)
  const documents = Object.fromEntries(pages.map((page) => [page.path,
    { pageId: page.id, versionId: page.versions[0]!.id }]))
  const release = await tx.platformSkillRelease.create({ data: {
    skillId, name: skill.name, description: skill.description,
    category: String(snapshot.metadata.category), documents,
    origin: skill.origin, source: skill.source ?? Prisma.DbNull, reviewId: review.id,
    endorsed,
  } })
  await tx.platformSkillVersion.updateMany({ where: { activeDraft: true, pageId: { in: pages.map(p => p.id) } },
    data: { activeDraft: false } })
  for (const page of pages) await tx.platformSkillPage.update({ where: { id: page.id }, data: {
    publishedVersionId: page.versions[0]!.id, status: 'published', revision: { increment: 1 },
  } })
  await tx.platformSkill.update({ where: { id: skillId }, data: {
    publishedReleaseId: release.id, revision: { increment: 1 },
  } })
  await audit(tx, actorId, skillId, decision ? 'skill.published_via_mcp'
    : review.state === 'clean' ? 'skill.published' : 'skill.published_on_approval')
  return { releaseId: release.id }
}

export const publishPlatformSkill = (prisma: PrismaClient, actorId: string, skillId: string, revision: number) =>
  prisma.$transaction(tx => releaseInTransaction(tx, actorId, skillId, revision))

/** Called exclusively inside the signed-in decision transaction. */
export const applyPlatformSkillPublication = (tx: Tx, actorId: string, skillId: string, revision: number,
  decision: ReviewedPublication) => releaseInTransaction(tx, actorId, skillId, revision, decision)

export const unpublishPlatformSkill = async (
  prisma: PrismaClient, actorId: string, skillId: string, revision: number,
) =>
  prisma.$transaction(async (tx) => {
    await assertOperator(tx, actorId)
    const skill = await lockSkill(tx, skillId)
    expectRevision(skill.revision, revision)
    await tx.platformSkillRelease.updateMany({ where: { skillId, revokedAt: null }, data: { revokedAt: new Date() } })
    await tx.platformSkillPage.updateMany({ where: { skillId, kind: 'document', status: 'published' },
      data: { publishedVersionId: null, status: 'draft', revision: { increment: 1 } } })
    await tx.platformSkill.update({ where: { id: skillId },
      data: { publishedReleaseId: null, revision: { increment: 1 } } })
    await audit(tx, actorId, skillId, 'skill.unpublished')
    return { unpublished: true }
  })
