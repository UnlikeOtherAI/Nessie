import type { PrismaClient } from '@prisma/client'

import type { NessieRecruit } from './registry.js'

/**
 * Whether a recruit's skill can be read: the platform skill exists and its
 * published release is not revoked. A run of an agent whose always-read skill
 * is unavailable is refused at admission (run-skill-admission.ts), so the hire
 * waits for this and the setup list names it to a platform superuser.
 */
export type RecruitSkillPublication = { published: boolean; skillId: string | null }

export const readRecruitSkillPublication = async (
  prisma: PrismaClient,
  recruit: NessieRecruit,
): Promise<RecruitSkillPublication> => {
  const skill = await prisma.platformSkill.findUnique({
    select: { id: true, publishedReleaseId: true }, where: { slug: recruit.skillSlug },
  })
  if (!skill?.publishedReleaseId) return { published: false, skillId: skill?.id ?? null }
  const release = await prisma.platformSkillRelease.findFirst({
    select: { id: true }, where: { id: skill.publishedReleaseId, revokedAt: null, skillId: skill.id },
  })
  return { published: release !== null, skillId: skill.id }
}
