import type { PrismaClient } from '@prisma/client'
import { PlatformSkillError } from './platform-skill-release.js'
import { platformPageRecord, platformSkillDetailRecord,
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
  return { data: page.map((row) => platformPageRecord({ ...row, versions: [] })),
    meta: { hasMore: rows.length > input.limit, prevCursor: null,
      nextCursor: rows.length > input.limit ? page.at(-1)!.id : null } }
}

export const getPlatformSkillPage = async (prisma: PrismaClient, skillId: string, pageId: string) => {
  const page = await prisma.platformSkillPage.findFirst({ where: { id: pageId, skillId },
    include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } } })
  if (!page) throw new PlatformSkillError(404, 'Skill document not found')
  if (page.publishedVersionId && page.versions[0]?.id !== page.publishedVersionId) {
    const version = await prisma.platformSkillVersion.findFirst({ where: { id: page.publishedVersionId, pageId } })
    if (version) page.versions.push(version)
  }
  return platformPageRecord(page)
}

export const listPlatformSkillVersions = async (
  prisma: PrismaClient, skillId: string, pageId: string, input: { cursor?: string; limit: number },
) => {
  const page = await prisma.platformSkillPage.findFirst({ where: { id: pageId, skillId }, select: { id: true } })
  if (!page) throw new PlatformSkillError(404, 'Skill document not found')
  const rows = await prisma.platformSkillVersion.findMany({ where: {
    pageId, ...(input.cursor ? { versionNumber: { lt: Number(input.cursor) } } : {}),
  }, orderBy: { versionNumber: 'desc' }, take: input.limit + 1 })
  const versions = rows.slice(0, input.limit)
  return { data: versions.map(platformVersionRecord), meta: {
    hasMore: rows.length > input.limit, prevCursor: null,
    nextCursor: rows.length > input.limit ? String(versions.at(-1)!.versionNumber) : null,
  } }
}
