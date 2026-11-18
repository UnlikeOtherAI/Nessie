import { PrismaClient } from '@prisma/client'
import { DEFAULT_TEAM_DATA_CONFIG } from '@nessie/config'
import type { TableColumnKind } from '@nessie/schemas'

import {
  createTeamDataConnections,
  dropTeamDatabase,
  ensureTeamDatabase,
  quoteIdent,
  quoteTdTable,
  resolveTeamDataSettings,
  type TableCatalog,
  type TeamDataConnections,
  type TeamDbClient,
} from '../../src/index.js'

// A real team database for the query tests: its own organisation, project
// and team, dropped afterwards. Tables are made with direct DDL matching
// storage.md, because creating them is another tranche's.

export const databaseUrl = process.env.DATABASE_URL
export const TEST_KEY_RING = 'team-data-query-test-ring-not-a-secret-0123456789'

export type TeamDbFixture = {
  teamId: string
  connections: TeamDataConnections
  write: <T>(fn: (client: TeamDbClient) => Promise<T>) => Promise<T>
  close: () => Promise<void>
}

export const openTeamDb = async (): Promise<TeamDbFixture> => {
  const database = { url: databaseUrl!, poolMax: 10, poolMin: 0, slowQueryMs: 0 }
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `Team queries ${Date.now()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Tables' } })
  const team = await prisma.team.create({ data: { name: 'Tables', projectId: project.id } })
  const connections = createTeamDataConnections({
    config: { database, teamData: DEFAULT_TEAM_DATA_CONFIG },
    prisma, encryptionKeyRing: TEST_KEY_RING,
    settings: resolveTeamDataSettings({ database, teamData: { ...DEFAULT_TEAM_DATA_CONFIG, poolMax: 3 } }),
  })
  await ensureTeamDatabase(connections, team.id)
  return {
    teamId: team.id,
    connections,
    write: (fn) => connections.withTeamDatabase(team.id, 'write', ({ client }) => fn(client)),
    close: async () => {
      await connections.close()
      await dropTeamDatabase(connections, team.id)
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.$disconnect()
    },
  }
}

const PG: Record<TableColumnKind, string> = {
  text: 'text', integer: 'bigint', decimal: 'numeric', boolean: 'boolean', date: 'date', instant: 'timestamptz',
  enum: 'text',
}

/** The bookkeeping rows and the physical table of a catalog, as `createTable` would leave them. */
export const createPhysicalTable = async (client: TeamDbClient, catalog: TableCatalog): Promise<void> => {
  const { table } = catalog
  await client.query({
    text: `INSERT INTO td.tables (id, key, name, physical, created_at, created_by, updated_at, updated_by)
      VALUES ($1, $2, $3, $4, now(), 'system', now(), 'system')`,
    values: [table.id, table.key, table.name, table.physical],
  })
  const columns = catalog.columns.map((column) => `, ${quoteIdent(column.physical)} ${PG[column.kind]}`).join('')
  await client.query(`CREATE TABLE ${quoteTdTable(table.physical)} (
    id text PRIMARY KEY, _seq bigserial NOT NULL, _version integer NOT NULL DEFAULT 1,
    _created_at timestamptz NOT NULL, _created_by text NOT NULL,
    _updated_at timestamptz NOT NULL, _updated_by text NOT NULL,
    _deleted_at timestamptz, _deleted_by text${columns})`)
  for (const column of catalog.columns) {
    await client.query({
      text: `INSERT INTO td.columns (id, table_id, key, name, kind, options, position, physical, created_at, created_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now(), 'system')`,
      values: [column.id, table.id, column.key, column.name, column.kind, JSON.stringify(column.options),
        column.position, column.physical],
    })
  }
}

export type SeedRow = { id: string; values: Record<string, unknown>; deleted?: boolean; createdAt?: string }

/** Rows by column key, in order; `_seq` follows the insert order. */
export const insertRows = async (client: TeamDbClient, catalog: TableCatalog, rows: readonly SeedRow[]) => {
  for (const row of rows) {
    const columns = catalog.columns.filter((column) => column.key in row.values)
    const values: unknown[] = [row.id, row.createdAt ?? '2026-11-01T00:00:00Z', row.deleted ? new Date() : null,
      ...columns.map((column) => row.values[column.key])]
    const names = columns.map((column) => `, ${quoteIdent(column.physical)}`).join('')
    const placeholders = columns.map((_, index) => `, $${index + 4}`).join('')
    await client.query({
      text: `INSERT INTO ${quoteTdTable(catalog.table.physical)}
        (id, _created_at, _created_by, _updated_at, _updated_by, _deleted_at${names})
        VALUES ($1, $2, 'user:test', $2, 'user:test', $3${placeholders})`,
      values,
    })
  }
}
