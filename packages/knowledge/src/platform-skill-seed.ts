import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { assertBundlePath, assertDocumentFilename } from './document-primitives.js'
import { serializePlatformSkillVersions } from './platform-skill-read.js'
import { validatePlatformSkillReferences } from './platform-skill-references.js'
import { resolvePlatformSkillCategory } from './platform-skill-categories.js'
import type { CatalogSourceSchema } from '@nessie/schemas'

export type InitialPlatformSkill = {
  slug: string; name: string; description: string; category: string;
  documents: { path: string; body: string }[];
  origin?: 'nessie' | 'community'; source?: ReturnType<typeof CatalogSourceSchema.parse>;
  defaultLoadMode?: 'available' | 'always' | null;
  publish?: false;
}

/** Explicit API bootstrap. A retained slug, including unpublished bundles, is never changed. */
export const ensureInitialPlatformSkills = async (
  prisma: PrismaClient, seeds: readonly InitialPlatformSkill[], options: { actorId?: string } = {},
): Promise<void> => {
  for (const seed of seeds) await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext('platform-skill-seed:' || ${seed.slug}))`)
    if (options.actorId && !(await tx.user.findUnique({ where: { id: options.actorId },
      select: { superAdmin: true } }))?.superAdmin) {
      throw new Error('Platform superuser access required')
    }
    if (await tx.platformSkill.findUnique({ where: { slug: seed.slug }, select: { id: true } })) return
    validatePlatformSkillReferences(seed.documents)
    if (seed.documents.length > 200 || !seed.documents.some((doc) => doc.path === 'SKILL.md' && doc.body.trim())) {
      throw new Error('Initial platform skill requires SKILL.md and at most 200 documents')
    }
    const category = await resolvePlatformSkillCategory(tx, seed)
    const skill = await tx.platformSkill.create({ data: {
      slug: seed.slug, name: seed.name, description: seed.description, categoryId: category.id,
      origin: seed.origin ?? 'nessie', source: seed.source ?? Prisma.DbNull, defaultLoadMode: seed.defaultLoadMode,
    } })
    const folders = new Map<string, string>()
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
      const pageId = randomUUID()
      await tx.platformSkillPage.create({ data: {
        id: pageId,
        skillId: skill.id, title: assertDocumentFilename(segments.at(-1)!), path, parentPageId,
        kind: 'document', status: 'draft', versions: serializePlatformSkillVersions([{
          id: randomUUID(),
          pageId,
          body: document.body,
          versionNumber: 1,
          authorId: options.actorId ?? 'nessie-platform',
          authorType: options.actorId ? 'user' : 'service',
          changeComment: 'Initial platform guidance',
          createdAt: new Date(),
        }]),
      } })
    }
    await tx.catalogCurationAudit.create({
      data: {
        subjectKind: 'platform_skill',
        subjectId: skill.id,
        actorId: options.actorId ?? 'nessie-platform',
        action: options.actorId ? 'skill.imported' : 'skill.seeded',
        details: {},
      },
    })
  })
}
