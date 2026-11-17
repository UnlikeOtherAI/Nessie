import type { PrismaClient } from '@prisma/client'

import type { NessieRecruit } from './registry.js'

/**
 * Whether a recruit's skills can be read: the skill it reads at the start of
 * every task and each skill holding that one's pages exist, and their
 * published releases are not revoked. A run of an agent whose always-read
 * skill is unavailable is refused at admission (run-skill-admission.ts), and
 * an index without its pages leaves the agent with no method, so the hire
 * waits for all of them and the setup list names the first one missing to a
 * platform superuser.
 */
export type RecruitSkillPublication = { published: boolean; skillId: string | null }

export const readRecruitSkillPublication = async (
  prisma: PrismaClient,
  recruit: NessieRecruit,
): Promise<RecruitSkillPublication> => {
  const slugs = [recruit.skillSlug, ...recruit.pageSkillSlugs]
  const skills = await prisma.platformSkill.findMany({
    select: { id: true, publishedReleaseId: true, slug: true }, where: { slug: { in: slugs } },
  })
  const releaseIds = skills.flatMap((skill) => (skill.publishedReleaseId ? [skill.publishedReleaseId] : []))
  const live = new Set((releaseIds.length === 0 ? [] : await prisma.platformSkillRelease.findMany({
    select: { id: true, skillId: true }, where: { id: { in: releaseIds }, revokedAt: null },
  })).map((release) => `${release.skillId}:${release.id}`))
  // In reading order: the index first, then its pages.
  for (const slug of slugs) {
    const skill = skills.find((row) => row.slug === slug)
    if (!skill?.publishedReleaseId || !live.has(`${skill.id}:${skill.publishedReleaseId}`)) {
      return { published: false, skillId: skill?.id ?? null }
    }
  }
  return { published: true, skillId: skills.find((row) => row.slug === recruit.skillSlug)?.id ?? null }
}
