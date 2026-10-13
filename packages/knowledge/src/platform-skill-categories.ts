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

/** Old category names are accepted at the migration boundary; every skill stores the stable ID. */
export const resolvePlatformSkillCategory = async (tx: Tx, input: { categoryId?: string; category?: string }) => {
  if (input.categoryId) {
    const category = await tx.platformSkillCategory.findFirst({ where: { id: input.categoryId, archivedAt: null } })
    if (!category) throw new PlatformSkillError(400, 'Choose an active category')
    return category
  }
  const name = input.category ?? 'Product guidance'
  const existing = await tx.platformSkillCategory.findUnique({ where: { name } })
  if (existing) {
    if (existing.archivedAt) throw new PlatformSkillError(400, 'Choose an active category')
    return existing
  }
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || 'category'
  return tx.platformSkillCategory.create({ data: { name, slug: `${base.slice(0, 65)}-${randomUUID().slice(0, 8)}` } })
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
    if (await tx.platformSkillCategory.findUnique({ where: { name: input.name } })) {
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
  if (category.revision !== input.revision) throw new PlatformSkillError(409,
    'Someone changed this since you opened it')
  if (input.archive && await tx.platformSkill.count({ where: { categoryId } })) {
    if (!input.moveToCategoryId || input.moveToCategoryId === categoryId) {
      throw new PlatformSkillError(409, 'Choose another category for these skills before archiving')
    }
    await resolvePlatformSkillCategory(tx, { categoryId: input.moveToCategoryId })
    await tx.platformSkill.updateMany({ where: { categoryId }, data: {
      categoryId: input.moveToCategoryId, revision: { increment: 1 },
    } })
  }
  return categoryRecord(await tx.platformSkillCategory.update({ where: { id: categoryId }, data: {
    name: input.name, position: input.position, ...(input.archive ? { archivedAt: new Date() } : {}),
    revision: { increment: 1 },
  } }))
})
