import type { PrismaClient } from '@prisma/client'
import { PlatformSkillError, parsePlatformSkillVersions, platformPageRecord, platformSkillDetailRecord,
  platformVersionRecord } from './platform-skill-read.js'

export { listPlatformSkillCategories } from './platform-skill-categories.js'

export const getPlatformSkill = async (prisma: PrismaClient, skillId: string) => {
  const skill = await prisma.platformSkill.findUnique({ where: { id: skillId }, include: { category: true } })
  if (!skill) throw new PlatformSkillError(404, 'Skill not found')
  return platformSkillDetailRecord(prisma, skill)
}

export const listPlatformSkillPages = async (
  prisma: PrismaClient, skillId: string, input: { cursor?: string; limit: number },
) => {
  await getPlatformSkill(prisma, skillId)
  const rows = await prisma.platformSkillPage.findMany({ where: {
    skillId, ...(input.cursor ? { id: { gt: input.cursor } } : {}),
  }, orderBy: { id: 'asc' }, take: input.limit + 1 })
  const page = rows.slice(0, input.limit)
  return { data: page.map((row) => platformPageRecord(row, false)),
    meta: { hasMore: rows.length > input.limit, prevCursor: null,
      nextCursor: rows.length > input.limit ? page.at(-1)!.id : null } }
}

export const getPlatformSkillPage = async (prisma: PrismaClient, skillId: string, pageId: string) => {
  const page = await prisma.platformSkillPage.findFirst({ where: { id: pageId, skillId } })
  if (!page) throw new PlatformSkillError(404, 'Skill document not found')
  return platformPageRecord(page)
}

export const listPlatformSkillVersions = async (
  prisma: PrismaClient, skillId: string, pageId: string, input: { cursor?: string; limit: number },
) => {
  const page = await prisma.platformSkillPage.findFirst({
    where: { id: pageId, skillId },
    select: { id: true, versions: true },
  })
  if (!page) throw new PlatformSkillError(404, 'Skill document not found')
  const cursorNum = input.cursor ? Number(input.cursor) : null
  const rows = parsePlatformSkillVersions(page.versions, page.id)
    .filter((v) => cursorNum === null || v.versionNumber < cursorNum)
    .slice(0, input.limit + 1)
  const versions = rows.slice(0, input.limit)
  return { data: versions.map(platformVersionRecord), meta: {
    hasMore: rows.length > input.limit, prevCursor: null,
    nextCursor: rows.length > input.limit ? String(versions.at(-1)!.versionNumber) : null,
  } }
}
