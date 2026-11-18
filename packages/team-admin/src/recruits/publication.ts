import type { Prisma, PrismaClient } from '@prisma/client'
import { agentPackageLead, type AgentPackage } from '@nessie/schemas'

import type { NessieRecruit } from './registry.js'

/**
 * Whether the skills an agent works from can be read: the skill it reads at
 * the start of every task and each skill holding that one's pages exist, and
 * their published releases are not revoked. A run of an agent whose
 * always-read skill is unavailable is refused at admission
 * (run-skill-admission.ts), and an index without its pages leaves the agent
 * with no method, so a hire waits for all of them and the setup list names
 * the first one missing to a platform superuser.
 */
export type RecruitSkillPublication = { published: boolean; skillId: string | null }

/** `slugs` in reading order; `first` is the skill whose id a published answer carries. */
const readSkillPublication = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  slugs: readonly string[],
  first: string | null,
): Promise<RecruitSkillPublication> => {
  if (slugs.length === 0) return { published: true, skillId: null }
  const skills = await prisma.platformSkill.findMany({
    select: { id: true, publishedReleaseId: true, slug: true }, where: { slug: { in: [...slugs] } },
  })
  const releaseIds = skills.flatMap((skill) => (skill.publishedReleaseId ? [skill.publishedReleaseId] : []))
  const live = new Set((releaseIds.length === 0 ? [] : await prisma.platformSkillRelease.findMany({
    select: { id: true, skillId: true }, where: { id: { in: releaseIds }, revokedAt: null },
  })).map((release) => `${release.skillId}:${release.id}`))
  for (const slug of slugs) {
    const skill = skills.find((row) => row.slug === slug)
    if (!skill?.publishedReleaseId || !live.has(`${skill.id}:${skill.publishedReleaseId}`)) {
      return { published: false, skillId: skill?.id ?? null }
    }
  }
  return { published: true, skillId: skills.find((row) => row.slug === first)?.id ?? null }
}

export const readRecruitSkillPublication = (
  prisma: PrismaClient,
  recruit: Pick<NessieRecruit, 'pageSkillSlugs' | 'skillSlug'>,
): Promise<RecruitSkillPublication> =>
  // In reading order: the index first, then its pages.
  readSkillPublication(prisma, [recruit.skillSlug, ...recruit.pageSkillSlugs], recruit.skillSlug)

/** Every skill a package's agents work from: the lead's first, then each agent's below it. */
export const packageSkillSlugs = (pkg: AgentPackage): string[] => {
  const lead = agentPackageLead(pkg)
  const ordered = [lead, ...pkg.agents.filter((agent) => agent.id !== lead.id)]
  return [...new Set(ordered.flatMap((agent) => [...(agent.skill ? [agent.skill] : []), ...(agent.pageSkills ?? [])]))]
}

/** A package can be hired only while every agent in it can read its method. */
export const readPackageSkillPublication = (
  prisma: PrismaClient | Prisma.TransactionClient,
  pkg: AgentPackage,
): Promise<RecruitSkillPublication> =>
  readSkillPublication(prisma, packageSkillSlugs(pkg), agentPackageLead(pkg).skill ?? null)
