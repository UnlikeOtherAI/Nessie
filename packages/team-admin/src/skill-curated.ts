import { createHash } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import { skillReferenceMimeType, utf8ByteLength } from '@nessie/schemas'

import { buildSkillArtifact } from './skill-artifacts.js'
import { listSkillBlueprints, type SkillBlueprint } from './skill-blueprints.js'

/**
 * Curated skills: one row per organisation per blueprint, upserted by
 * `(organizationId, curatedSlug)` under the lock shape `ensureGlobalAgent`
 * takes, so every install has them and a deploy's new or changed blueprint
 * lands on the next read of the directory — no migration, no announcement.
 */

const CURATED_ACTOR = { createdByActorType: 'system', createdByActorId: 'nessie' } as const

/** What the stored row must match for the blueprint to count as applied. */
const blueprintFingerprint = (blueprint: SkillBlueprint): string =>
  createHash('sha256').update(JSON.stringify({
    name: blueprint.name,
    description: blueprint.description,
    instructions: blueprint.instructions,
    toolIds: blueprint.toolIds,
    rules: blueprint.rules,
    references: (blueprint.references ?? []).map((reference) => [reference.name, reference.body]),
  })).digest('hex')

const rowFingerprint = (row: {
  name: string
  description: string
  instructions: string
  toolIds: string[]
  rules: string[]
  references: { name: string; body: string }[]
}): string =>
  createHash('sha256').update(JSON.stringify({
    name: row.name,
    description: row.description,
    instructions: row.instructions,
    toolIds: row.toolIds,
    rules: row.rules,
    references: [...row.references].sort((a, b) => a.name.localeCompare(b.name)).map((r) => [r.name, r.body]),
  })).digest('hex')

const referenceRows = (blueprint: SkillBlueprint) => (blueprint.references ?? []).map((reference) => {
  const mimeType = skillReferenceMimeType(reference.name)
  if (!mimeType) throw new Error(`curated skill ${blueprint.slug}: reference ${reference.name} is not a text file`)
  return {
    name: reference.name,
    body: reference.body,
    mimeType,
    bytes: utf8ByteLength(reference.body),
    contentHash: createHash('sha256').update(reference.body, 'utf8').digest('hex'),
  }
})

/** A blueprint's slug, unless a custom skill took it before the blueprint shipped. */
const freeCuratedSlug = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  slug: string,
): Promise<string> => {
  for (let attempt = 1; attempt < 100; attempt += 1) {
    const candidate = attempt === 1 ? slug : `${slug}-${attempt}`
    const taken = await tx.skill.findUnique({
      where: { organizationId_slug: { organizationId, slug: candidate } }, select: { id: true },
    })
    if (!taken) return candidate
  }
  throw new Error(`curated skill ${slug}: no free slug`)
}

export const ensureCuratedSkill = async (
  prisma: PrismaClient,
  blueprint: SkillBlueprint,
  organizationId: string,
): Promise<string> =>
  prisma.$transaction(async (tx) => {
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(hashtext(${organizationId}), hashtext(${`curated_skill:${blueprint.slug}`}))
    `
    const existing = await tx.skill.findUnique({
      where: { organizationId_curatedSlug: { organizationId, curatedSlug: blueprint.slug } },
      select: {
        id: true, name: true, description: true, instructions: true, toolIds: true, rules: true,
        references: { select: { name: true, body: true } },
      },
    })
    if (existing && rowFingerprint(existing) === blueprintFingerprint(blueprint)) return existing.id
    const { artifact, artifactHash } = await buildSkillArtifact(blueprint.instructions)
    const content = {
      name: blueprint.name,
      description: blueprint.description,
      instructions: blueprint.instructions,
      artifact: artifact as Prisma.InputJsonValue,
      artifactHash,
      toolIds: [...blueprint.toolIds],
      rules: [...blueprint.rules],
    }
    if (existing) {
      await tx.skillReference.deleteMany({ where: { skillId: existing.id } })
      const row = await tx.skill.update({
        where: { id: existing.id },
        data: {
          ...content,
          archivedAt: null,
          revision: { increment: 1 },
          references: { create: referenceRows(blueprint) },
        },
        select: { id: true },
      })
      return row.id
    }
    const row = await tx.skill.create({
      data: {
        organizationId,
        kind: 'curated',
        curatedSlug: blueprint.slug,
        slug: await freeCuratedSlug(tx, organizationId, blueprint.slug),
        ...content,
        ...CURATED_ACTOR,
        references: { create: referenceRows(blueprint) },
      },
      select: { id: true },
    })
    return row.id
  }, { timeout: 30_000 })

/**
 * Bring an organisation's curated rows up to this build's blueprints. One
 * read when nothing changed; a locked upsert per blueprint that is missing or
 * differs. Called from the directory's reads, so it costs nothing until a
 * blueprint exists.
 */
export const ensureCuratedSkills = async (prisma: PrismaClient, organizationId: string): Promise<void> => {
  const blueprints = listSkillBlueprints()
  if (blueprints.length === 0) return
  const rows = await prisma.skill.findMany({
    where: { organizationId, kind: 'curated' },
    select: {
      curatedSlug: true, name: true, description: true, instructions: true, toolIds: true, rules: true,
      archivedAt: true, references: { select: { name: true, body: true } },
    },
  })
  const bySlug = new Map(rows.map((row) => [row.curatedSlug, row]))
  for (const blueprint of blueprints) {
    const row = bySlug.get(blueprint.slug)
    if (row && row.archivedAt === null && rowFingerprint(row) === blueprintFingerprint(blueprint)) continue
    await ensureCuratedSkill(prisma, blueprint, organizationId)
  }
}
