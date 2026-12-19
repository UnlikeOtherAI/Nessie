import { Prisma, type PrismaClient } from '@prisma/client'
import type { SkillReferenceInput } from '@nessie/schemas'
import { sealClosedSkillArtifact, sha256Hex } from './skill-artifact.js'
import { CURATED_SKILL_BLUEPRINTS, type CuratedSkillBlueprint } from './skill-blueprints.js'

export const mapSkillReferencesForWrite = (references: readonly SkillReferenceInput[]) =>
  references.map((ref) => ({
    body: ref.body,
    contentHash: sha256Hex(ref.body),
    mimeType: ref.mimeType,
    name: ref.name,
  }))

/** Upsert one curated blueprint for an organisation (idempotent, concurrent-safe). */
export const ensureCuratedSkill = async (
  prisma: PrismaClient,
  organizationId: string,
  blueprint: CuratedSkillBlueprint,
): Promise<{ id: string; slug: string }> => {
  const { artifact, artifactHash } = sealClosedSkillArtifact(blueprint.instructions, 'TENANT')
  const refs = mapSkillReferencesForWrite(blueprint.references)

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      SELECT pg_advisory_xact_lock(
        hashtextextended(${`curated_skill:${organizationId}:${blueprint.curatedSlug}`}, 0)
      )
    `)

    const existing = await tx.skill.findUnique({
      where: {
        organizationId_curatedSlug: {
          curatedSlug: blueprint.curatedSlug,
          organizationId,
        },
      },
      include: { references: true },
    })

    if (!existing) {
      return tx.skill.create({
        data: {
          artifact: artifact as Prisma.InputJsonValue,
          artifactHash,
          createdByActorId: 'nessie-curated',
          createdByActorType: 'system',
          curatedSlug: blueprint.curatedSlug,
          description: blueprint.description,
          instructions: blueprint.instructions,
          kind: 'curated',
          name: blueprint.name,
          organizationId,
          references: { create: refs },
          rules: [...blueprint.rules],
          slug: blueprint.curatedSlug,
          toolIds: [...blueprint.toolIds],
        },
        select: { id: true, slug: true },
      })
    }

    const refsChanged = existing.references.length !== refs.length
      || refs.some((ref) => !existing.references.some(
        (cur) => cur.name === ref.name && cur.contentHash === ref.contentHash,
      ))
    const contentChanged = existing.artifactHash !== artifactHash
      || existing.name !== blueprint.name
      || existing.description !== blueprint.description
      || JSON.stringify(existing.toolIds) !== JSON.stringify(blueprint.toolIds)
      || JSON.stringify(existing.rules) !== JSON.stringify(blueprint.rules)
      || refsChanged

    if (!contentChanged) {
      return { id: existing.id, slug: existing.slug }
    }

    return tx.skill.update({
      data: {
        artifact: artifact as Prisma.InputJsonValue,
        artifactHash,
        description: blueprint.description,
        instructions: blueprint.instructions,
        name: blueprint.name,
        references: {
          deleteMany: {},
          create: refs,
        },
        revision: { increment: 1 },
        rules: [...blueprint.rules],
        toolIds: [...blueprint.toolIds],
      },
      select: { id: true, slug: true },
      where: { id: existing.id },
    })
  })
}

export const ensureCuratedSkillsForOrganization = async (
  prisma: PrismaClient,
  organizationId: string,
): Promise<void> => {
  for (const blueprint of CURATED_SKILL_BLUEPRINTS) {
    await ensureCuratedSkill(prisma, organizationId, blueprint)
  }
}
