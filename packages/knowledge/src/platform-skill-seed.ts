import { Prisma, type PrismaClient } from '@prisma/client'
import { assertBundlePath, assertDocumentFilename } from './document-primitives.js'
import { validatePlatformSkillReferences } from './platform-skill-references.js'

export type InitialPlatformSkill = {
  slug: string; name: string; description: string; category: string;
  documents: { path: string; body: string }[];
}

/** Explicit API bootstrap. A retained slug, including unpublished bundles, is never changed. */
export const ensureInitialPlatformSkills = async (
  prisma: PrismaClient, seeds: readonly InitialPlatformSkill[],
): Promise<void> => {
  for (const seed of seeds) await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('platform-skill-seed:' || ${seed.slug}))`)
    if (await tx.platformSkill.findUnique({ where: { slug: seed.slug }, select: { id: true } })) return
    validatePlatformSkillReferences(seed.documents)
    if (seed.documents.length > 200 || !seed.documents.some((doc) => doc.path === 'SKILL.md' && doc.body.trim())) {
      throw new Error('Initial platform skill requires SKILL.md and at most 200 documents')
    }
    const skill = await tx.platformSkill.create({ data: {
      slug: seed.slug, name: seed.name, description: seed.description, category: seed.category,
    } })
    const folders = new Map<string, string>()
    const documents: Record<string, { pageId: string; versionId: string }> = Object.create(null)
    for (const document of seed.documents) {
      const path = assertBundlePath(document.path)
      if (!path.endsWith('.md') || document.body.length > 200_000) throw new Error('Invalid initial skill document')
      const segments = path.split('/')
      let parentPageId: string | null = null
      for (let depth = 1; depth < segments.length; depth += 1) {
        const folderPath = segments.slice(0, depth).join('/')
        let folderId = folders.get(folderPath)
        if (!folderId) {
          const folder: { id: string } = await tx.platformSkillPage.create({ data: {
            skillId: skill.id, title: assertDocumentFilename(segments[depth - 1]!), path: folderPath,
            parentPageId, kind: 'folder', status: 'published',
          }, select: { id: true } })
          folderId = folder.id; folders.set(folderPath, folderId)
        }
        parentPageId = folderId
      }
      const page = await tx.platformSkillPage.create({ data: {
        skillId: skill.id, title: assertDocumentFilename(segments.at(-1)!), path, parentPageId,
        kind: 'document', status: 'published', versions: { create: {
          body: document.body, versionNumber: 1, authorId: 'nessie-platform', authorType: 'service',
          changeComment: 'Initial platform guidance',
        } },
      }, include: { versions: true } })
      const version = page.versions[0]!
      await tx.platformSkillPage.update({ where: { id: page.id }, data: { publishedVersionId: version.id } })
      documents[path] = { pageId: page.id, versionId: version.id }
    }
    const release = await tx.platformSkillRelease.create({ data: {
      skillId: skill.id, name: seed.name, description: seed.description, category: seed.category, documents,
    } })
    await tx.platformSkill.update({ where: { id: skill.id }, data: { publishedReleaseId: release.id } })
    await tx.platformSkillAudit.create({ data: { skillId: skill.id, actorId: 'nessie-platform', action: 'skill.seeded' } })
  })
}
