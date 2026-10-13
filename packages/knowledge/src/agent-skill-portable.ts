import type { Prisma, PrismaClient } from '@prisma/client'
import { PortableAgentSkillPolicySchema, UnavailableAgentSkillSelectionSchema } from '@nessie/schemas'
import { z } from 'zod'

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
  // Stable configuration survives withdrawal; live reads and admission decide release eligibility.
  const skills = await tx.platformSkill.findMany({ where: { slug: { in: portable.selections.map(row => row.slug) } },
    select: { id: true, slug: true } })
  const unavailableSelections = portable.selections.filter(row => !skills.some(skill => skill.slug === row.slug))
  await tx.agentSkillPolicy.upsert({ where: { agentId }, create: { agentId, mode: portable.mode,
    unavailableSelections },
    update: { mode: portable.mode, unavailableSelections, revision: { increment: 1 } } })
  await tx.agentSkillSelection.deleteMany({ where: { agentId } })
  const data = portable.selections.flatMap(row => {
    const skill = skills.find(skill => skill.slug === row.slug)
    return skill ? [{ agentId, skillId: skill.id, loadMode: row.loadMode }] : []
  })
  if (data.length) await tx.agentSkillSelection.createMany({ data })
}

export const copyAgentSkillPolicy = async (tx: Prisma.TransactionClient, sourceAgentId: string,
  targetAgentId: string): Promise<void> => {
  await importPortableAgentSkillPolicy(tx, targetAgentId, await readPortableAgentSkillPolicy(tx, sourceAgentId))
}
