import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import type { TableLimits, TablePredicate } from '@nessie/schemas'

import {
  createTeamDataConnections,
  dropTeamDatabase,
  quoteIdent,
  resolveTeamDataSettings,
  type PredicateCompiler,
  type TableActor,
  type TableViewer,
  type TeamDataDeps,
} from '../src/index.js'

// A team of its own per test: an organisation, a project, a team and its
// connections. Everything it made is dropped when the test ends, databases
// and roles included. Exports nothing global.

export const databaseUrl = process.env.DATABASE_URL
export const dbTest = databaseUrl ? test : test.skip
const ring = 'team-data-test-ring-not-a-secret-0123456789'

export type TablesFixture = Awaited<ReturnType<typeof tablesFixture>>

/** A viewer whose project reach is a fixed set: what a resolver would have answered. */
export const fakeViewer = (
  base: { teamId: string; organizationId: string }, options: {
    actor?: TableActor; reads?: readonly string[]; widens?: readonly string[]
  } = {},
): TableViewer => ({
  ...base,
  actor: options.actor ?? { kind: 'user', userId: randomUUID() },
  readsProject: async (projectId) => (options.reads ?? []).includes(projectId),
  mayWidenProject: async (projectId) => (options.widens ?? []).includes(projectId),
})

export const tablesFixture = async (t: TestContext, limits: Partial<TableLimits> = {}) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Tables ${randomUUID()}` } })
  const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Anchor' } })
  const team = await prisma.team.create({ data: { name: 'Tables', projectId: anchor.id } })
  const config = {
    database: { url: databaseUrl!, poolMax: 10, poolMin: 0, slowQueryMs: 0 },
    teamData: DEFAULT_TEAM_DATA_CONFIG,
  }
  const resolved = resolveTeamDataSettings(config)
  const settings = { ...resolved, limits: { ...resolved.limits, ...limits } }
  const connections = createTeamDataConnections({ config, prisma, encryptionKeyRing: ring, settings })
  const userIds: string[] = []
  t.after(async () => {
    await connections.close()
    await dropTeamDatabase(connections, team.id)
    await prisma.organization.delete({ where: { id: organization.id } })
    if (userIds.length > 0) await prisma.user.deleteMany({ where: { id: { in: userIds } } })
    await prisma.$disconnect()
  })
  let clock = new Date('2026-11-17T09:00:00Z')
  const deps: TeamDataDeps = { teamData: connections, prisma, now: () => clock }
  const base = { teamId: team.id, organizationId: organization.id }
  return {
    prisma, organization, team, anchor, connections, deps, base,
    viewer: fakeViewer(base),
    /** Move the fixture's clock. */
    setNow: (next: Date) => { clock = next },
    /** A user row the test owns, dropped afterwards. */
    user: async () => {
      const user = await prisma.user.create({ data: { email: `${randomUUID()}@tables.test`, displayName: 'Tables' } })
      userIds.push(user.id)
      return user
    },
  }
}

/**
 * The test stand-in for the query tranche's compiler: `eq` on one column, or
 * `isNull`, nothing else. The real compiler is `src/query`'s.
 */
export const eqCompiler: PredicateCompiler = (predicate: TablePredicate, catalog) => {
  if (predicate.kind !== 'predicate') throw new Error('test compiler: one predicate only')
  const column = catalog.columns.find((candidate) => candidate.key === predicate.field)
  if (!column) throw new Error('test compiler: unknown field')
  if (predicate.op === 'isNull') return { text: `${quoteIdent(column.physical)} IS NULL`, values: [] }
  if (predicate.op !== 'eq') throw new Error('test compiler: eq only')
  return { text: `${quoteIdent(column.physical)}::text = $1::text`, values: [String(predicate.value)] }
}
