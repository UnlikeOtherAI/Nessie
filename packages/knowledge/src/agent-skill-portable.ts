import type { Prisma, PrismaClient } from '@prisma/client'
import { PortableAgentSkillPolicySchema, UnavailableAgentSkillSelectionSchema } from '@nessie/schemas'
import { z } from 'zod'
import { assertPlatformSkillReleaseReview } from './platform-skill-review.js'

type Db = PrismaClient | Prisma.TransactionClient
const PortableSchema = PortableAgentSkillPolicySchema
export type PortableAgentSkillPolicy = z.infer<typeof PortableSchema>

export const readPortableAgentSkillPolicy = async (db: Db, agentId: string): Promise<PortableAgentSkillPolicy> => {
  const [policy, choices] = await Promise.all([db.agentSkillPolicy.findUnique({ where: { agentId } }),
    db.agentSkillSelection.findMany({ where: { agentId }, include: { skill: { select: { slug: true } } } })])
  return PortableSchema.parse({ mode: policy?.mode ?? 'all_published', selections: [
    ...choices.map(row => ({ slug: row.skill.slug, loadMode: row.loadMode })),
    ...UnavailableAgentSkillSelectionSchema.array().parse(policy?.unavailableSelections ?? []),
  ] })
}

/** Caller owns destination authorization and transaction; unresolved slugs never widen selected-only. */
export const importPortableAgentSkillPolicy = async (tx: Prisma.TransactionClient, agentId: string,
  raw: unknown): Promise<void> => {
  const portable = PortableSchema.parse(raw)
  const skills = await tx.platformSkill.findMany({ where: { slug: { in: portable.selections.map(row => row.slug) } },
    include: { releases: { where: { revokedAt: null } } } })
  const eligible: typeof skills = []
  for (const skill of skills) {
    // A negative choice grants nothing and must survive withdrawal or a missing release.
    if (portable.selections.some(row => row.slug === skill.slug && row.loadMode === 'excluded')) {
      eligible.push(skill)
      continue
    }
    const release = skill.releases.find(row => row.id === skill.publishedReleaseId)
    if (!release) continue
    try {
      await assertPlatformSkillReleaseReview(tx, skill.slug, release)
      eligible.push(skill)
    } catch { /* Unavailable. */ }
  }
  const unavailableSelections = portable.selections.filter(row => !eligible.some(skill => skill.slug === row.slug))
  await tx.agentSkillPolicy.upsert({ where: { agentId }, create: { agentId, mode: portable.mode,
    unavailableSelections },
    update: { mode: portable.mode, unavailableSelections, revision: { increment: 1 } } })
  await tx.agentSkillSelection.deleteMany({ where: { agentId } })
  const data = portable.selections.flatMap(row => {
    const skill = eligible.find(skill => skill.slug === row.slug)
    return skill ? [{ agentId, skillId: skill.id, loadMode: row.loadMode }] : []
  })
  if (data.length) await tx.agentSkillSelection.createMany({ data })
}

export const copyAgentSkillPolicy = async (tx: Prisma.TransactionClient, sourceAgentId: string,
  targetAgentId: string): Promise<void> => {
  await importPortableAgentSkillPolicy(tx, targetAgentId, await readPortableAgentSkillPolicy(tx, sourceAgentId))
}
