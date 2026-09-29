import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import {
  CreateSkillBodySchema,
  UpdateSkillBodySchema,
  slugifySkillName,
  type AuthorizedActionContext,
  type CreateSkillBody,
  type SkillFollowingAgent,
  type SkillListSource,
  type SkillRecord,
  type UpdateSkillBody,
} from '@nessie/schemas'

import { buildSkillArtifact, SkillArtifactError } from './skill-artifacts.js'
import { assertCanEditSkill, canEditSkill, resolveSkillViewer, SkillError, type SkillViewer } from './skill-authority.js'
import { isKnownSkillToolId, isReservedSkillSlug } from './skill-blueprints.js'
import { ensureCuratedSkills } from './skill-curated.js'

/**
 * The skills directory (docs/standards/skills.md): one per organisation, read
 * by any member, written by the routes, the worker's tools and the Designer
 * through these functions alone. Every write seals the instructions through
 * deep.agent's promotion and audits itself in its own transaction.
 */

export const skillDirectoryLock = (tx: Prisma.TransactionClient, organizationId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`skills:${organizationId}`}, 0))`

export const skillReferenceSelect = {
  id: true, name: true, mimeType: true, bytes: true, contentHash: true, createdAt: true,
} satisfies Prisma.SkillReferenceSelect

/** What every read of a skill loads: its files' names and the count of visible agents it is on for. */
export const skillInclude = (viewer: SkillViewer) => ({
  references: { orderBy: { name: 'asc' as const }, select: skillReferenceSelect },
  _count: { select: { agentSkills: { where: { agent: viewer.agentWhere } } } },
})

type SkillRow = Prisma.SkillGetPayload<{ include: ReturnType<typeof skillInclude> }>

export const toSkillRecord = (row: SkillRow, viewer: SkillViewer): SkillRecord => ({
  id: row.id,
  organizationId: row.organizationId,
  kind: row.kind,
  curatedSlug: row.curatedSlug,
  slug: row.slug,
  name: row.name,
  description: row.description,
  instructions: row.instructions,
  toolIds: row.toolIds,
  rules: row.rules,
  revision: row.revision,
  artifactHash: row.artifactHash,
  createdBy: { actorType: row.createdByActorType, actorId: row.createdByActorId },
  archivedAt: row.archivedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  references: row.references.map((reference) => ({
    id: reference.id,
    name: reference.name,
    mimeType: reference.mimeType as SkillRecord['references'][number]['mimeType'],
    bytes: reference.bytes,
    contentHash: reference.contentHash,
    createdAt: reference.createdAt.toISOString(),
  })),
  enabledAgentCount: row._count.agentSkills,
  viewerCanEdit: canEditSkill(viewer, row),
})

/** Refuse a tool id this installation cannot name, naming it. */
export const assertKnownSkillToolIds = (toolIds: readonly string[]): void => {
  const unknown = toolIds.filter((toolId) => !isKnownSkillToolId(toolId))
  if (unknown.length > 0) {
    throw new SkillError(
      'SKILL_UNKNOWN_TOOL', `Not a tool in this installation: ${unknown.join(', ')}`, 400, 'toolIds', { toolIds: unknown },
    )
  }
}

const sealInstructions = async (instructions: string) => {
  try {
    return await buildSkillArtifact(instructions)
  } catch (error) {
    if (error instanceof SkillArtifactError) throw new SkillError('SKILL_INSTRUCTIONS_REFUSED', error.message, 400, 'instructions')
    throw error
  }
}

export const requireSkill = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  viewer: SkillViewer,
  skillId: string,
): Promise<SkillRow> => {
  const row = await prisma.skill.findFirst({
    where: { id: skillId, organizationId: viewer.actor.organizationId },
    include: skillInclude(viewer),
  })
  if (!row) throw new SkillError('SKILL_NOT_FOUND', 'Skill not found.', 404)
  return row
}

export const listSkills = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  input: { source?: SkillListSource } = {},
): Promise<SkillRecord[]> => {
  const viewer = await resolveSkillViewer(prisma, context)
  await ensureCuratedSkills(prisma, viewer.actor.organizationId)
  const source = input.source ?? 'all'
  const rows = await prisma.skill.findMany({
    where: {
      organizationId: viewer.actor.organizationId,
      archivedAt: null,
      ...(source === 'all' ? {} : { kind: source }),
    },
    orderBy: [{ name: 'asc' }, { createdAt: 'asc' }],
    include: skillInclude(viewer),
  })
  return rows.map((row) => toSkillRecord(row, viewer))
}

export type SkillDetail = { skill: SkillRecord; agents: SkillFollowingAgent[] }

export const getSkill = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  skillId: string,
): Promise<SkillDetail> => {
  const viewer = await resolveSkillViewer(prisma, context)
  await ensureCuratedSkills(prisma, viewer.actor.organizationId)
  const row = await requireSkill(prisma, viewer, skillId)
  const following = await prisma.agentSkill.findMany({
    where: { skillId: row.id, agent: viewer.agentWhere },
    orderBy: { enabledAt: 'desc' },
    select: {
      enabledAt: true,
      agent: { select: { id: true, name: true, agentKind: true, systemManaged: true, visibility: true } },
    },
  })
  return {
    skill: toSkillRecord(row, viewer),
    agents: following.map((entry) => ({
      id: entry.agent.id,
      name: entry.agent.name,
      agentKind: entry.agent.agentKind,
      systemManaged: entry.agent.systemManaged,
      visibility: entry.agent.visibility,
      enabledAt: entry.enabledAt.toISOString(),
    })),
  }
}

/** Refuse a slug already in the directory (archived rows keep theirs) or reserved by a blueprint. */
export const assertSkillSlugFree = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  slug: string,
): Promise<void> => {
  if (isReservedSkillSlug(slug)) {
    throw new SkillError('SKILL_SLUG_RESERVED', `“${slug}” is a skill Nessie provides.`, 409, 'slug', { slug })
  }
  const taken = await tx.skill.findUnique({
    where: { organizationId_slug: { organizationId, slug } }, select: { id: true, name: true, archivedAt: true },
  })
  if (taken) {
    throw new SkillError(
      'SKILL_SLUG_TAKEN', `A skill named “${slug}” already exists here.`, 409, 'slug',
      { slug, skill: { id: taken.id, name: taken.name, archived: taken.archivedAt !== null } },
    )
  }
}

export type InsertSkillInput = {
  body: CreateSkillBody
  slug: string
  references?: readonly { name: string; body: string; mimeType: string; bytes: number; contentHash: string }[]
}

/** The one insert create and import share, inside the caller's locked transaction. */
export const insertCustomSkill = async (
  tx: Prisma.TransactionClient,
  viewer: SkillViewer,
  input: InsertSkillInput,
): Promise<SkillRow> => {
  const { artifact, artifactHash } = await sealInstructions(input.body.instructions)
  return tx.skill.create({
    data: {
      organizationId: viewer.actor.organizationId,
      kind: 'custom',
      slug: input.slug,
      name: input.body.name,
      description: input.body.description,
      instructions: input.body.instructions,
      artifact: artifact as Prisma.InputJsonValue,
      artifactHash,
      toolIds: [...input.body.toolIds],
      rules: [...input.body.rules],
      createdByActorType: 'user',
      createdByActorId: viewer.actor.userId,
      ...(input.references && input.references.length > 0
        ? { references: { create: input.references.map((reference) => ({ ...reference })) } }
        : {}),
    },
    include: skillInclude(viewer),
  })
}

export const createSkill = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  input: unknown,
): Promise<SkillRecord> => {
  const body = CreateSkillBodySchema.parse(input)
  const viewer = await resolveSkillViewer(prisma, context)
  assertKnownSkillToolIds(body.toolIds)
  const slug = body.slug ?? slugifySkillName(body.name)
  if (!slug) throw new SkillError('SKILL_SLUG_REQUIRED', 'The name gives no usable slug; choose one.', 400, 'slug')
  return prisma.$transaction(async (tx) => {
    await skillDirectoryLock(tx, viewer.actor.organizationId)
    await assertSkillSlugFree(tx, viewer.actor.organizationId, slug)
    const row = await insertCustomSkill(tx, viewer, { body, slug })
    await writeAuditEntryInTransaction(tx, {
      organizationId: viewer.actor.organizationId,
      actorType: 'user',
      actorId: viewer.actor.userId,
      action: 'skill.created',
      resourceType: 'skill',
      resourceId: row.id,
      outcome: 'success',
      requestId: context.actionContext.requestId,
      metadata: { slug, kind: 'custom', toolCount: body.toolIds.length, ruleCount: body.rules.length },
    })
    return toSkillRecord(row, viewer)
  }, { timeout: 30_000 })
}

const sameStrings = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((value, index) => value === right[index])

export const updateSkill = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  skillId: string,
  input: unknown,
): Promise<SkillRecord> => {
  const body: UpdateSkillBody = UpdateSkillBodySchema.parse(input)
  const viewer = await resolveSkillViewer(prisma, context)
  if (body.toolIds) assertKnownSkillToolIds(body.toolIds)
  return prisma.$transaction(async (tx) => {
    await skillDirectoryLock(tx, viewer.actor.organizationId)
    const current = await requireSkill(tx, viewer, skillId)
    assertCanEditSkill(viewer, current)
    const changed: string[] = []
    const data: Prisma.SkillUpdateInput = {}
    if (body.name !== undefined && body.name !== current.name) { data.name = body.name; changed.push('name') }
    if (body.description !== undefined && body.description !== current.description) {
      data.description = body.description
      changed.push('description')
    }
    if (body.instructions !== undefined && body.instructions !== current.instructions) {
      const { artifact, artifactHash } = await sealInstructions(body.instructions)
      data.instructions = body.instructions
      data.artifact = artifact as Prisma.InputJsonValue
      data.artifactHash = artifactHash
      changed.push('instructions')
    }
    if (body.toolIds !== undefined && !sameStrings(body.toolIds, current.toolIds)) {
      data.toolIds = [...body.toolIds]
      changed.push('toolIds')
    }
    if (body.rules !== undefined && !sameStrings(body.rules, current.rules)) {
      data.rules = [...body.rules]
      changed.push('rules')
    }
    if (changed.length === 0) return toSkillRecord(current, viewer)
    const row = await tx.skill.update({
      where: { id: current.id },
      data: { ...data, revision: { increment: 1 } },
      include: skillInclude(viewer),
    })
    await writeAuditEntryInTransaction(tx, {
      organizationId: viewer.actor.organizationId,
      actorType: 'user',
      actorId: viewer.actor.userId,
      action: 'skill.updated',
      resourceType: 'skill',
      resourceId: row.id,
      outcome: 'success',
      requestId: context.actionContext.requestId,
      metadata: { slug: row.slug, changed, revision: row.revision },
    })
    return toSkillRecord(row, viewer)
  }, { timeout: 30_000 })
}

/** Remove from the directory: the row and its switches stay, hidden, so a run that pinned it still resolves. */
export const archiveSkill = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  skillId: string,
): Promise<SkillRecord> => {
  const viewer = await resolveSkillViewer(prisma, context)
  return prisma.$transaction(async (tx) => {
    await skillDirectoryLock(tx, viewer.actor.organizationId)
    const current = await requireSkill(tx, viewer, skillId)
    assertCanEditSkill(viewer, current)
    const row = await tx.skill.update({
      where: { id: current.id }, data: { archivedAt: new Date() }, include: skillInclude(viewer),
    })
    await writeAuditEntryInTransaction(tx, {
      organizationId: viewer.actor.organizationId,
      actorType: 'user',
      actorId: viewer.actor.userId,
      action: 'skill.archived',
      resourceType: 'skill',
      resourceId: row.id,
      outcome: 'success',
      requestId: context.actionContext.requestId,
      metadata: { slug: row.slug, enabledAgentCount: row._count.agentSkills },
    })
    return toSkillRecord(row, viewer)
  }, { timeout: 30_000 })
}
