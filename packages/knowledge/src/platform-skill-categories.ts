import { Prisma, type PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { PlatformSkillCategorySchema, type UpdatePlatformSkillCategorySchema } from '@nessie/schemas'
import { PlatformSkillError } from './platform-skill-read.js'

type Tx = Prisma.TransactionClient
export const categoryRecord = (row: { id: string; slug: string; name: string; position: number;
  revision: number; archivedAt: Date | null }) => PlatformSkillCategorySchema.parse({
  ...row, archivedAt: row.archivedAt?.toISOString() ?? null,
})

const operator = async (tx: Tx, actorId: string) => {
  if (!(await tx.user.findUnique({ where: { id: actorId }, select: { superAdmin: true } }))?.superAdmin) {
    throw new PlatformSkillError(403, 'Platform superuser access required')
  }
}

const lockName = (tx: Tx, name: string) => tx.$executeRaw(
  Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`platform-skill-category:${name}`}, 0))`)

const claimName = async (tx: Tx, name: string, categoryId: string) => {
  const aliasOwner = await tx.platformSkillCategory.findFirst({ where: { aliases: { has: name } } })
  const current = await tx.platformSkillCategory.findUnique({ where: { name } })
  if ((aliasOwner && aliasOwner.id !== categoryId) || (current && current.id !== categoryId)) {
    throw new PlatformSkillError(409, 'This name belongs to an existing category or historical category link')
  }
  if (!aliasOwner) {
    const owner = current?.id === categoryId ? current : await tx.platformSkillCategory.findUniqueOrThrow({ where: { id: categoryId } })
    if (!owner.aliases.includes(name)) {
      await tx.platformSkillCategory.update({
        where: { id: categoryId },
        data: { aliases: [...owner.aliases, name] },
      })
    }
  }
}

/** Old category names are accepted at the migration boundary; every skill stores the stable ID. */
export const resolvePlatformSkillCategory = async (tx: Tx, input: { categoryId?: string; category?: string }) => {
  if (input.categoryId) {
    const category = await tx.platformSkillCategory.findFirst({ where: { id: input.categoryId, archivedAt: null } })
    if (!category) throw new PlatformSkillError(400, 'Choose an active category')
    return category
  }
  const name = input.category ?? 'Product guidance'
  await lockName(tx, name)
  const existing = await tx.platformSkillCategory.findFirst({ where: { aliases: { has: name } } })
    ?? await tx.platformSkillCategory.findUnique({ where: { name } })
  if (existing) {
    if (existing.archivedAt) throw new PlatformSkillError(400, 'Choose an active category')
    await claimName(tx, name, existing.id)
    return existing
  }
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || 'category'
  const created = await tx.platformSkillCategory.create({
    data: { name, slug: `${base.slice(0, 65)}-${randomUUID().slice(0, 8)}`, aliases: [name] } })
  return created
}

export const listPlatformSkillCategories = async (prisma: PrismaClient, input: { cursor?: string; limit: number }) => {
  const rows = await prisma.platformSkillCategory.findMany({ where: { archivedAt: null,
    ...(input.cursor ? { id: { gt: input.cursor } } : {}) }, orderBy: { id: 'asc' }, take: input.limit + 1 })
  const page = rows.slice(0, input.limit)
  return { data: page.map(categoryRecord), meta: { hasMore: rows.length > input.limit, prevCursor: null,
    nextCursor: rows.length > input.limit ? page.at(-1)!.id : null } }
}

export const createPlatformSkillCategory = (prisma: PrismaClient, actorId: string,
  input: { name: string; position: number }) =>
  prisma.$transaction(async (tx) => {
    await operator(tx, actorId)
    await lockName(tx, input.name)
    if (await tx.platformSkillCategory.findFirst({ where: { aliases: { has: input.name } } })
      || await tx.platformSkillCategory.findUnique({ where: { name: input.name } })) {
      throw new PlatformSkillError(409, 'A category with this name already exists')
    }
    const category = await resolvePlatformSkillCategory(tx, { category: input.name })
    return categoryRecord(await tx.platformSkillCategory.update({ where: { id: category.id },
      data: { position: input.position } }))
  })

export const updatePlatformSkillCategory = (
  prisma: PrismaClient, actorId: string, categoryId: string,
    input: ReturnType<typeof UpdatePlatformSkillCategorySchema.parse>,
) => prisma.$transaction(async (tx) => {
  await operator(tx, actorId)
  await tx.$queryRaw(Prisma.sql`SELECT id FROM platform_skill_categories WHERE id = ${categoryId}::uuid FOR UPDATE`)
  const category = await tx.platformSkillCategory.findUnique({ where: { id: categoryId } })
  if (!category) throw new PlatformSkillError(404, 'Category not found')
  if (category.archivedAt) throw new PlatformSkillError(409, 'This category was archived')
  if (category.revision !== input.revision) throw new PlatformSkillError(409,
    'Someone changed this since you opened it')
  if (input.name && input.name !== category.name) {
    await lockName(tx, input.name)
    await claimName(tx, input.name, categoryId)
  }
  await claimName(tx, category.name, categoryId)
  if (input.archive && (input.moveToCategoryId || await tx.platformSkill.count({ where: { categoryId } }))) {
    if (!input.moveToCategoryId || input.moveToCategoryId === categoryId) {
      throw new PlatformSkillError(409, 'Choose another category for these skills before archiving')
    }
    const target = await resolvePlatformSkillCategory(tx, { categoryId: input.moveToCategoryId })
    await tx.platformSkill.updateMany({ where: { categoryId }, data: {
      categoryId: input.moveToCategoryId, revision: { increment: 1 },
    } })
    const latestSource = await tx.platformSkillCategory.findUniqueOrThrow({ where: { id: categoryId } })
    if (latestSource.aliases.length > 0) {
      const merged = [...new Set([...target.aliases, ...latestSource.aliases])]
      await tx.platformSkillCategory.update({ where: { id: input.moveToCategoryId }, data: { aliases: merged } })
      await tx.platformSkillCategory.update({ where: { id: categoryId }, data: { aliases: [] } })
    }
  }
  return categoryRecord(await tx.platformSkillCategory.update({ where: { id: categoryId }, data: {
    name: input.name, position: input.position, ...(input.archive ? { archivedAt: new Date() } : {}),
    revision: { increment: 1 },
  } }))
})
