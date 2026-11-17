import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { agentInSelectedTeamWhere, buildAgentVisibilityWhere, buildVisibleAgentWhere,
  conversableSiteAgentFilter } from '@nessie/db'
import { listAgentsPage, type AgentEntitlementScope } from '../src/agent-list.js'

// Freeze the pre-D composition here. Comparing two readers that both call the
// changed builder would let an accidental audience change agree with itself.
const legacyEntitlement = (scope: AgentEntitlementScope): Prisma.AgentWhereInput => ({
  AND: [buildAgentVisibilityWhere({ organizationId: scope.organizationId, userId: scope.userId })],
  deletedAt: null, organizationId: scope.organizationId, siteAgentInstallation: conversableSiteAgentFilter(),
  OR: [buildVisibleAgentWhere({ organizationId: scope.organizationId, teamId: scope.teamId, userId: scope.userId }),
    ...(scope.includeUnbound ? [{ systemManaged: false, AND: [agentInSelectedTeamWhere(scope.teamId)] }] : []),
    { organizationId: scope.organizationId, systemManaged: true }],
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('SQL pages preserve entitlement, literal search and insertion-safe cursors', async () => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const queries: string[] = []
  const statements: Array<{ query: string; params: string }> = []
  let drain: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('agent_list_count_marker')) drain?.()
    else { queries.push(event.query); statements.push(event) }
  })
  const flush = async () => {
    const seen = new Promise<void>(resolve => { drain = resolve })
    await prisma.$queryRaw`SELECT 1 AS agent_list_count_marker`
    await seen
  }
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `paging-${suffix}` } })
  const users: string[] = []
  try {
    const teams = []
    for (const name of ['A', 'B']) {
      const anchor = await prisma.project.create({ data: { name, organizationId: org.id } })
      const team = await prisma.team.create({ data: { name, projectId: anchor.id } })
      await prisma.project.update({ where: { id: anchor.id }, data: { teamId: team.id } })
      teams.push({ team, anchor })
    }
    const channel = await prisma.channel.create({ data: { organizationId: org.id,
      teamId: teams[0]!.team.id, projectId: teams[0]!.anchor.id, slug: `paging-${suffix}`,
      label: 'Public', visibility: 'public' } })
    for (const [index, role] of ['owner', 'admin', 'member', 'member'].entries()) {
      const user = await prisma.user.create({ data: { email: `paging-${index}-${suffix}@example.test` } })
      users.push(user.id)
      await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id,
        role: role as 'owner' | 'admin' | 'member' } })
      await prisma.teamMember.create({ data: { userId: user.id, teamId: teams[index === 3 ? 1 : 0]!.team.id } })
    }
    const base = { organizationId: org.id, teamId: teams[0]!.team.id }
    const parent = await prisma.agent.create({ data: { ...base, name: 'Parent' } })
    for (const data of [
      { name: 'Public bound', bindings: { create: { channelId: channel.id } } },
      { name: 'Personal', visibility: 'private' as const, ownerUserId: users[2]! },
      { name: 'System', systemManaged: true },
      { name: 'Retired', deletedAt: new Date() },
      { name: 'Child', parentAgentId: parent.id },
      { name: 'Sibling', teamId: teams[1]!.team.id, ownerUserId: users[3]! },
      { name: 'Literal%_needle', role: 'MixedCASE' },
    ]) await prisma.agent.create({ data: { ...base, ...data } })
    for (const [index, userId] of users.entries()) {
      const teamId = teams[index === 3 ? 1 : 0]!.team.id
      const scope = { organizationId: org.id, teamId, userId, includeUnbound: index < 2 }
      const old = await prisma.agent.findMany({ where: legacyEntitlement(scope),
        select: { id: true, parentAgentId: true } })
      const expected = old.filter(row => !row.parentAgentId).map(row => row.id).sort()
      const page = await listAgentsPage(prisma, scope, 'all', { limit: 100 })
      assert.deepEqual(page.data.map(row => row.id).sort(), expected)
      const names = new Set(page.data.map(row => row.name))
      assert.equal(names.has('Public bound'), index !== 3, 'channel reach remains inside the selected team')
      assert.equal(names.has('Personal'), index === 2, 'only the personal agent owner sees it')
      assert.equal(names.has('Parent'), index < 2, 'owners and admins retain unbound team agents')
      assert.equal(names.has('Sibling'), index === 3, 'the other-team member keeps their own selected-team entitlement')
      assert.equal(names.has('System'), true, 'the existing system tier stays visible')
      assert.ok(!names.has('Retired') && !names.has('Child'), 'retired agents and helpers stay out of the page')
    }
    const scope = { ...base, userId: users[0]!, includeUnbound: true }
    for (const q of ['%_', 'mixedcase']) {
      const page = await listAgentsPage(prisma, scope, 'all', { q })
      assert.deepEqual(page.data.map(row => row.name), ['Literal%_needle'])
    }
    const original = await listAgentsPage(prisma, scope, 'all', { limit: 100 })
    const first = await listAgentsPage(prisma, scope, 'all', { limit: 2 })
    await prisma.agent.create({ data: { ...base, name: 'AAA inserted before cursor' } })
    const next = await listAgentsPage(prisma, scope, 'all', { limit: 2, cursor: first.meta.nextCursor ?? undefined })
    assert.deepEqual(next.data.map(row => row.id), original.data.slice(2, 4).map(row => row.id),
      'inserting before the cursor neither skips nor repeats an existing row')
    await prisma.agent.createMany({ data: Array.from({ length: 5000 }, (_, index) => ({
      ...base, ownerUserId: users[0]!, name: `Bulk ${String(index).padStart(5, '0')}`,
      role: index % 97 === 0 ? 'Needle role' : 'assistant',
    })) })
    for (const limit of [1, 25, 100]) {
      await flush(); queries.length = 0
      await listAgentsPage(prisma, scope, 'all', { limit })
      await flush()
      console.log(`agent-list query count: ${limit} rows, ${queries.length} queries`)
      assert.ok(queries.length <= 6, `${limit} rows: ${queries.length} queries`)
      assert.ok(!queries.some(sql => /SELECT .*"id" FROM .*"agents".*$/s.test(sql)
        && !sql.includes('LIMIT') && !sql.includes('COUNT')), 'no unbounded entitled-ID read')
    }
    // Plan measurements change global planner/index state, so they are local-only
    // and opt in explicitly on the tranche's isolated throwaway database.
    if (process.env.NESSIE_AGENT_LIST_EXPLAIN === '1') {
      const indexes = ['agents_list_name_idx', 'agents_list_team_idx', 'agents_list_name_trgm_idx',
        'agents_list_role_trgm_idx', 'channels_list_visibility_idx', 'agents_list_team_name_idx',
        'agents_list_system_name_idx', 'channels_list_project_visibility_idx', 'channels_list_team_visibility_idx']
      // Model CREATE INDEX over the seeded data, as the migration would do;
      // immediate inserts into an empty GIN index otherwise fill its pending list.
      for (const name of indexes) await prisma.$executeRawUnsafe(`REINDEX INDEX ${name}`)
      await prisma.$executeRawUnsafe('ANALYZE agents')
      for (const q of [undefined, 'Needle']) {
        await flush(); statements.length = 0
        await listAgentsPage(prisma, scope, 'all', { limit: 25, q })
        await flush()
        const selected = statements.filter(row => row.query.trimStart().startsWith('SELECT')
          && /\bagents\b/.test(row.query) && /LIMIT|count\(/i.test(row.query))
        const explain = async (db: Pick<PrismaClient, '$queryRawUnsafe' | '$executeRawUnsafe'>, phase: string) => {
          for (const row of selected) {
            // PREPARE infers the same UUID/enum parameter types as the model query;
            // replaying raw JS strings as typed text parameters would change the plan or fail.
            const values = (JSON.parse(row.params) as unknown[]).map(value => value === null ? 'NULL'
              : typeof value === 'number' || typeof value === 'boolean' ? String(value)
                : `'${String(value).replace(/'/g, "''")}'`).join(', ')
            await db.$executeRawUnsafe(`PREPARE fast_agents_list_plan AS ${row.query}`)
            try {
              const plan = await db.$queryRawUnsafe<Array<{ 'QUERY PLAN': string }>>(
                `EXPLAIN (ANALYZE, BUFFERS) EXECUTE fast_agents_list_plan (${values})`)
              console.log(`agent-list ${phase} search=${q ?? '(none)'} ${/count\(/i.test(row.query) ? 'count' : 'page'}`)
              console.log(plan.map(line => line['QUERY PLAN']).join('\n'))
            } finally {
              await db.$executeRawUnsafe('DEALLOCATE fast_agents_list_plan')
            }
          }
        }
        await prisma.$transaction(tx => explain(tx, 'after'), { timeout: 60_000 })
        const rollback = new Error('rollback measurement indexes')
        await assert.rejects(prisma.$transaction(async tx => {
          for (const name of indexes) {
            await tx.$executeRawUnsafe(`DROP INDEX ${name}`)
          }
          await explain(tx, 'before indexes')
          throw rollback
        }, { timeout: 60_000 }), rollback)
      }
    }
  } finally {
    await prisma.agent.deleteMany({ where: { organizationId: org.id, parentAgentId: { not: null } } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
  }
})
