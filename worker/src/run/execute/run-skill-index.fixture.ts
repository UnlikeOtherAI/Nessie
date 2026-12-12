import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

/** Models the actual cursor/published/allowed-ID clauses; unfamiliar scope clauses fail the fixture. */
export const skillIndexFixture = (count = 1) => {
  const skills = Array.from({ length: count }, (_, index) => ({
    id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
    slug: `skill-${index}`, publishedReleaseId: randomUUID() as string | null,
    categoryId: randomUUID(), defaultLoadMode: null,
  }))
  const releases = skills.map(skill => ({ id: skill.publishedReleaseId!, skillId: skill.id,
    name: `Guide ${skill.slug}`, description: 'Use for an appropriate task. '.repeat(20), category: 'Workflows',
    revokedAt: null as Date | null, source: null, reviewId: null,
  }))
  const excluded = new Set<string>()
  let queries = 0
  type Where = { id?: { gt?: string }; defaultLoadMode?: unknown; publishedReleaseId?: { not: null };
    AND?: { id: { in: string[] } }[] }
  const prisma = {
    agent: { findUnique: async () => ({ skillPolicy: { mode: 'all_published', revision: 0, unavailableSelections: [] } }) },
    agentSkillSelection: {
      findMany: async () => [...excluded].map(skillId => ({ skillId, loadMode: 'excluded',
        skill: { ...skills.find(skill => skill.id === skillId)!, releases: [] } })),
      findUnique: async ({ where }: { where: { agentId_skillId: { skillId: string } } }) =>
        excluded.has(where.agentId_skillId.skillId) ? { loadMode: 'excluded' } : null,
    },
    platformSkill: {
      findMany: async (input: { where: Where; take?: number }) => {
        queries++
        if (input.where.defaultLoadMode) return []
        assert.deepEqual(Object.keys(input.where).sort(),
          ['AND', ...(input.where.id ? ['id'] : []), 'publishedReleaseId'].sort())
        assert.deepEqual(input.where.publishedReleaseId, { not: null })
        const rows = skills.filter(skill => skill.publishedReleaseId
          && (!input.where.id?.gt || skill.id > input.where.id.gt)
          && (input.where.AND ?? []).every(clause => {
            assert.deepEqual(Object.keys(clause), ['id'])
            return clause.id.in.includes(skill.id)
          }))
        return rows.slice(0, input.take)
      },
      findUnique: async ({ where }: { where: { id: string } }) => skills.find(skill => skill.id === where.id) ?? null,
    },
    platformSkillRelease: { findFirst: async ({ where }: {
      where: { id: string; skillId: string; revokedAt: null }
    }) => {
      assert.equal(where.revokedAt, null)
      return releases.find(release => release.id === where.id && release.skillId === where.skillId
        && release.revokedAt === null) ?? null
    } },
    platformSkillVersion: { findMany: async () => { throw new Error('Document bodies were fetched') } },
  } as unknown as PrismaClient
  return { prisma, skills, releases, excluded, queries: () => queries,
    ids: skills.map(skill => skill.id),
    pins: Object.fromEntries(skills.map(skill => [skill.id, skill.publishedReleaseId!])) }
}
