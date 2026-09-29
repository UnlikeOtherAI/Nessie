import type { PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  classifySkillImportFiles,
  ImportSkillBodySchema,
  parseSkillFile,
  SKILL_FILE_NAME,
  SkillContentSchema,
  SkillFileError,
  utf8ByteLength,
  writeSkillFile,
  type AuthorizedActionContext,
  type SkillImportResult,
} from '@nessie/schemas'

import { resolveSkillViewer, SkillError } from './skill-authority.js'
import { isKnownSkillToolId } from './skill-blueprints.js'
import { hashSkillReferenceBody } from './skill-references.js'
import { assertSkillSlugFree, insertCustomSkill, requireSkill, skillDirectoryLock, toSkillRecord } from './skills.js'

/**
 * `SKILL.md` in and out (docs/standards/skills.md → "Import and export"). An
 * import takes pasted text, one file or a folder: it refuses a missing name
 * or description by field, refuses a taken slug rather than renaming, drops
 * tool ids this installation cannot name and says which, imports the text
 * files beside the skill, and names every script or other file it left out.
 * An export writes the file and its references as a folder, curated skills
 * included.
 */

export const importSkill = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  input: unknown,
): Promise<SkillImportResult> => {
  const body = ImportSkillBodySchema.parse(input)
  const viewer = await resolveSkillViewer(prisma, context)
  const classified = classifySkillImportFiles(body.files)
  if (!classified.skillFile) {
    throw new SkillError('SKILL_FILE_MISSING', `The import needs a ${SKILL_FILE_NAME}.`, 400, 'files')
  }
  let parsed
  try {
    parsed = parseSkillFile(classified.skillFile.body)
  } catch (error) {
    if (error instanceof SkillFileError) throw new SkillError('SKILL_FILE_INVALID', error.message, 400, error.field)
    throw error
  }
  const unknownToolIds = parsed.toolIds.filter((toolId) => !isKnownSkillToolId(toolId))
  const content = SkillContentSchema.safeParse({
    name: parsed.name,
    description: parsed.description,
    instructions: parsed.instructions,
    toolIds: parsed.toolIds.filter((toolId) => isKnownSkillToolId(toolId)),
    rules: parsed.rules,
  })
  if (!content.success) {
    const issue = content.error.issues[0]
    throw new SkillError('SKILL_FILE_INVALID', issue?.message ?? 'The skill file is not valid.', 400,
      String(issue?.path[0] ?? 'instructions'))
  }
  const slug = body.slug ?? parsed.slug
  const references = classified.references.map((reference) => ({
    name: reference.name,
    body: reference.body,
    mimeType: reference.mimeType,
    bytes: utf8ByteLength(reference.body),
    contentHash: hashSkillReferenceBody(reference.body),
  }))
  const skill = await prisma.$transaction(async (tx) => {
    await skillDirectoryLock(tx, viewer.actor.organizationId)
    await assertSkillSlugFree(tx, viewer.actor.organizationId, slug)
    const row = await insertCustomSkill(tx, viewer, { body: content.data, slug, references })
    await writeAuditEntryInTransaction(tx, {
      organizationId: viewer.actor.organizationId,
      actorType: 'user',
      actorId: viewer.actor.userId,
      action: 'skill.imported',
      resourceType: 'skill',
      resourceId: row.id,
      outcome: 'success',
      requestId: context.actionContext.requestId,
      metadata: {
        slug,
        referenceCount: references.length,
        skippedCount: classified.skipped.length,
        unknownToolCount: unknownToolIds.length,
      },
    })
    return toSkillRecord(row, viewer)
  }, { timeout: 30_000 })
  return { skill, unknownToolIds, skipped: classified.skipped }
}

export type SkillExport = { slug: string; files: { name: string; body: string }[] }

/** The folder a skill exports as: `SKILL.md` first, then each reference by its name. */
export const exportSkill = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  skillId: string,
): Promise<SkillExport> => {
  const viewer = await resolveSkillViewer(prisma, context)
  const row = await requireSkill(prisma, viewer, skillId)
  const references = await prisma.skillReference.findMany({
    where: { skillId: row.id }, orderBy: { name: 'asc' }, select: { name: true, body: true },
  })
  return {
    slug: row.slug,
    files: [
      { name: SKILL_FILE_NAME, body: writeSkillFile({ ...row, references }) },
      ...references,
    ],
  }
}
