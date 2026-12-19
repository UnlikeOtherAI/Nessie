import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  formatSkillMarkdown,
  normalizeSkillSlug,
  prepareSkillFolderImport,
  SkillCreateInputSchema,
  SkillImportInputSchema,
  SkillUpdateInputSchema,
  type SkillCreateInput,
  type SkillDetail,
  type SkillImportInput,
  type SkillKind,
  type SkillSummary,
  type SkillUpdateInput,
} from '@nessie/schemas'
import { sealClosedSkillArtifact } from './skill-artifact.js'
import {
  ensureCuratedSkillsForOrganization,
  mapSkillReferencesForWrite,
} from './skill-seeding.js'

export class SkillServiceError extends Error {
  readonly code: 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT' | 'VALIDATION' | 'READ_ONLY'
  readonly status: number

  constructor(
    code: 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT' | 'VALIDATION' | 'READ_ONLY',
    message: string,
  ) {
    super(message)
    this.name = 'SkillServiceError'
    this.code = code
    this.status = code === 'NOT_FOUND' ? 404
      : code === 'FORBIDDEN' ? 403
        : code === 'CONFLICT' ? 409
          : 400
  }
}

export type SkillActor = {
  actorId: string
  actorType: 'user' | 'agent' | 'system'
  isOrgAdmin?: boolean
  organizationId: string
  userRole?: string
}

const isOrgAdminRole = (actor: SkillActor): boolean =>
  actor.isOrgAdmin === true
  || actor.actorType === 'system'
  || actor.userRole === 'owner'
  || actor.userRole === 'admin'

const toSkillSummary = (row: {
  _count: { agentSkills: number; references: number }
  archivedAt: Date | null
  createdAt: Date
  curatedSlug: string | null
  description: string
  id: string
  kind: string
  name: string
  revision: number
  slug: string
  toolIds: string[]
  updatedAt: Date
}): SkillSummary => ({
  agentCount: row._count.agentSkills,
  archivedAt: row.archivedAt ? row.archivedAt.toISOString() : null,
  createdAt: row.createdAt.toISOString(),
  curatedSlug: row.curatedSlug,
  description: row.description,
  id: row.id,
  kind: row.kind as SkillKind,
  name: row.name,
  referenceCount: row._count.references,
  revision: row.revision,
  slug: row.slug,
  toolIds: row.toolIds,
  updatedAt: row.updatedAt.toISOString(),
})

export const listSkills = async (
  prisma: PrismaClient,
  input: {
    includeArchived?: boolean
    kind?: 'curated' | 'custom' | 'all'
    organizationId: string
  },
): Promise<SkillSummary[]> => {
  await ensureCuratedSkillsForOrganization(prisma, input.organizationId)

  const rows = await prisma.skill.findMany({
    include: {
      _count: { select: { agentSkills: true, references: true } },
    },
    orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    where: {
      ...(input.includeArchived ? {} : { archivedAt: null }),
      ...(input.kind && input.kind !== 'all' ? { kind: input.kind } : {}),
      organizationId: input.organizationId,
    },
  })
  return rows.map(toSkillSummary)
}

export const getSkillDetail = async (
  prisma: PrismaClient,
  input: { actor?: SkillActor; organizationId: string; skillId: string },
): Promise<SkillDetail> => {
  const row = await prisma.skill.findFirst({
    include: {
      _count: { select: { agentSkills: true, references: true } },
      agentSkills: {
        include: {
          agent: { select: { agentKind: true, deletedAt: true, id: true, name: true, role: true } },
        },
      },
      references: { orderBy: { name: 'asc' } },
    },
    where: { id: input.skillId, organizationId: input.organizationId },
  })
  if (!row) throw new SkillServiceError('NOT_FOUND', 'Skill not found')

  const canEdit = row.kind === 'custom' && Boolean(
    input.actor && (isOrgAdminRole(input.actor) || row.createdByActorId === input.actor.actorId),
  )

  return {
    ...toSkillSummary(row),
    agents: row.agentSkills
      .filter((entry) => entry.agent.deletedAt === null)
      .map((entry) => ({
        agentKind: entry.agent.agentKind,
        id: entry.agent.id,
        name: entry.agent.name,
        role: entry.agent.role,
      })),
    artifactHash: row.artifactHash,
    canEdit,
    instructions: row.instructions,
    references: row.references.map((ref) => ({
      body: ref.body,
      contentHash: ref.contentHash,
      id: ref.id,
      mimeType: ref.mimeType,
      name: ref.name,
    })),
    rules: row.rules,
  }
}

export const createSkill = async (
  prisma: PrismaClient,
  actor: SkillActor,
  rawInput: SkillCreateInput,
): Promise<SkillDetail> => {
  const parsed = SkillCreateInputSchema.safeParse(rawInput)
  if (!parsed.success) {
    throw new SkillServiceError('VALIDATION', parsed.error.issues[0]?.message ?? 'Invalid skill input')
  }
  const input = parsed.data
  const slug = input.slug ?? normalizeSkillSlug(input.name)
  const { artifact, artifactHash } = sealClosedSkillArtifact(input.instructions, 'TENANT')
  const refs = mapSkillReferencesForWrite(input.references)

  const created = await prisma.$transaction(async (tx) => {
    const existing = await tx.skill.findUnique({
      select: { id: true },
      where: { organizationId_slug: { organizationId: actor.organizationId, slug } },
    })
    if (existing) {
      throw new SkillServiceError('CONFLICT', `A skill with slug "${slug}" already exists in this organisation`)
    }

    const row = await tx.skill.create({
      data: {
        artifact: artifact as Prisma.InputJsonValue,
        artifactHash,
        createdByActorId: actor.actorId,
        createdByActorType: actor.actorType,
        description: input.description,
        instructions: input.instructions,
        kind: 'custom',
        name: input.name,
        organizationId: actor.organizationId,
        references: { create: refs },
        rules: input.rules,
        slug,
        toolIds: input.toolIds,
      },
      select: { id: true },
    })

    await writeAuditEntryInTransaction(tx, {
      action: 'skill.created',
      actorId: actor.actorId,
      actorType: actor.actorType,
      metadata: { kind: 'custom', name: input.name, slug },
      organizationId: actor.organizationId,
      outcome: 'success',
      requestId: `skill.created:${row.id}`,
      resourceId: row.id,
      resourceType: 'skill',
    })
    return row
  })

  return getSkillDetail(prisma, { actor, organizationId: actor.organizationId, skillId: created.id })
}

export const updateSkill = async (
  prisma: PrismaClient,
  actor: SkillActor,
  skillId: string,
  rawInput: SkillUpdateInput,
): Promise<SkillDetail> => {
  const parsed = SkillUpdateInputSchema.safeParse(rawInput)
  if (!parsed.success) {
    throw new SkillServiceError('VALIDATION', parsed.error.issues[0]?.message ?? 'Invalid skill update')
  }
  const input = parsed.data

  await prisma.$transaction(async (tx) => {
    const existing = await tx.skill.findFirst({
      where: { id: skillId, organizationId: actor.organizationId },
    })
    if (!existing) throw new SkillServiceError('NOT_FOUND', 'Skill not found')
    if (existing.kind === 'curated') {
      throw new SkillServiceError('READ_ONLY', 'Curated skills are read-only; export and import as a custom copy')
    }
    if (!isOrgAdminRole(actor) && existing.createdByActorId !== actor.actorId) {
      throw new SkillServiceError('FORBIDDEN', 'Only the skill creator or an organisation admin may edit this skill')
    }

    const nextInstructions = input.instructions ?? existing.instructions
    const sealed = input.instructions !== undefined
      ? sealClosedSkillArtifact(nextInstructions, 'TENANT')
      : null

    const changedFields: string[] = []
    if (input.name !== undefined && input.name !== existing.name) changedFields.push('name')
    if (input.description !== undefined && input.description !== existing.description) changedFields.push('description')
    if (input.instructions !== undefined) changedFields.push('instructions')
    if (input.toolIds !== undefined) changedFields.push('toolIds')
    if (input.rules !== undefined) changedFields.push('rules')
    if (input.references !== undefined) changedFields.push('references')

    await tx.skill.update({
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(sealed ? {
          artifact: sealed.artifact as Prisma.InputJsonValue,
          artifactHash: sealed.artifactHash,
          instructions: nextInstructions,
        } : {}),
        ...(input.toolIds !== undefined ? { toolIds: input.toolIds } : {}),
        ...(input.rules !== undefined ? { rules: input.rules } : {}),
        ...(input.references !== undefined ? {
          references: {
            deleteMany: {},
            create: mapSkillReferencesForWrite(input.references),
          },
        } : {}),
        revision: { increment: 1 },
      },
      where: { id: existing.id },
    })

    await writeAuditEntryInTransaction(tx, {
      action: 'skill.updated',
      actorId: actor.actorId,
      actorType: actor.actorType,
      metadata: { changedFields, slug: existing.slug },
      organizationId: actor.organizationId,
      outcome: 'success',
      requestId: `skill.updated:${existing.id}`,
      resourceId: existing.id,
      resourceType: 'skill',
    })
  })

  return getSkillDetail(prisma, { actor, organizationId: actor.organizationId, skillId })
}

export const archiveSkill = async (
  prisma: PrismaClient,
  actor: SkillActor,
  skillId: string,
): Promise<SkillDetail> => {
  await prisma.$transaction(async (tx) => {
    const existing = await tx.skill.findFirst({
      where: { id: skillId, organizationId: actor.organizationId },
    })
    if (!existing) throw new SkillServiceError('NOT_FOUND', 'Skill not found')
    if (existing.kind === 'curated') {
      throw new SkillServiceError('READ_ONLY', 'Curated skills cannot be archived')
    }
    if (!isOrgAdminRole(actor) && existing.createdByActorId !== actor.actorId) {
      throw new SkillServiceError('FORBIDDEN', 'Only the skill creator or an organisation admin may archive this skill')
    }

    await tx.skill.update({
      data: { archivedAt: new Date() },
      where: { id: existing.id },
    })
    await writeAuditEntryInTransaction(tx, {
      action: 'skill.archived',
      actorId: actor.actorId,
      actorType: actor.actorType,
      metadata: { slug: existing.slug },
      organizationId: actor.organizationId,
      outcome: 'success',
      requestId: `skill.archived:${existing.id}`,
      resourceId: existing.id,
      resourceType: 'skill',
    })
  })

  return getSkillDetail(prisma, { actor, organizationId: actor.organizationId, skillId })
}

export const importSkill = async (
  prisma: PrismaClient,
  actor: SkillActor,
  rawInput: SkillImportInput,
  knownToolIds?: ReadonlySet<string>,
): Promise<{
  droppedToolIds: string[]
  skill: SkillDetail
  skippedFiles: Array<{ name: string; reason: string }>
}> => {
  const parsed = SkillImportInputSchema.safeParse(rawInput)
  if (!parsed.success) {
    throw new SkillServiceError('VALIDATION', parsed.error.issues[0]?.message ?? 'Invalid import payload')
  }
  const folder = prepareSkillFolderImport({
    files: parsed.data.files,
    markdown: parsed.data.markdown,
  })
  const droppedToolIds: string[] = []
  const validToolIds = knownToolIds
    ? folder.parsed.toolIds.filter((id) => {
        if (knownToolIds.has(id) || id.startsWith('group:')) return true
        droppedToolIds.push(id)
        return false
      })
    : folder.parsed.toolIds

  const slug = parsed.data.slug ?? normalizeSkillSlug(folder.parsed.name)
  const skill = await createSkill(prisma, actor, {
    description: folder.parsed.description,
    instructions: folder.parsed.instructions,
    name: folder.parsed.name,
    references: folder.references,
    rules: folder.parsed.rules,
    slug,
    toolIds: validToolIds,
  })

  await prisma.$transaction(async (tx) => {
    await writeAuditEntryInTransaction(tx, {
      action: 'skill.imported',
      actorId: actor.actorId,
      actorType: actor.actorType,
      metadata: {
        droppedToolIds,
        referenceCount: folder.references.length,
        skippedFiles: folder.skippedFiles.map((f) => f.name),
        slug: skill.slug,
      },
      organizationId: actor.organizationId,
      outcome: 'success',
      requestId: `skill.imported:${skill.id}`,
      resourceId: skill.id,
      resourceType: 'skill',
    })
  })

  return { droppedToolIds, skill, skippedFiles: folder.skippedFiles }
}

export const exportSkill = async (
  prisma: PrismaClient,
  input: { organizationId: string; skillId: string },
): Promise<{ files: Array<{ body: string; mimeType: string; name: string }>; slug: string }> => {
  const detail = await getSkillDetail(prisma, input)
  const markdown = formatSkillMarkdown({
    description: detail.description,
    instructions: detail.instructions,
    name: detail.name,
    references: detail.references.map((ref) => ref.name),
    rules: detail.rules,
    toolIds: detail.toolIds,
  })
  return {
    files: [
      { body: markdown, mimeType: 'text/markdown', name: 'SKILL.md' },
      ...detail.references.map((ref) => ({
        body: ref.body ?? '',
        mimeType: ref.mimeType,
        name: ref.name,
      })),
    ],
    slug: detail.slug,
  }
}
