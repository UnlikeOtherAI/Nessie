import { randomUUID } from 'node:crypto'

import type {
  TableColumn, TableCreateRequest, TableLimits, TableSummary, TableUpdateRequest, TeamDatabaseFailureCode,
  TeamDatabaseWireState,
} from '@nessie/schemas'

import type { TableAccessDecision } from '../access.js'
import { assertTeamDatabaseHasRoom } from '../connections/index.js'
import { appendTableChange, changedFields } from '../history/log.js'
import { ensureTeamDatabase, getTeamDatabaseStatus } from '../placement/index.js'
import { tableActorRef, type TableCatalogColumn, type TableViewer, type TeamDataDeps } from '../types.js'
import { liveTableKeys, lockTableSet, selectColumns, selectTables, type CatalogTable } from './bookkeeping.js'
import { insertColumn } from './column-write.js'
import { createRowTable } from './ddl.js'
import {
  findTable, inTeamDatabase, loadDeletedReadableTable, loadReadableTable, nowOf, readableTables,
} from './load.js'
import { keyFromName, newTablePhysical, uniqueKey } from './names.js'
import { pointer, refuse } from './refusal.js'

// Tables: list, read, create, change, delete to the bin and restore. The
// bookkeeping and the DDL change in one transaction.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Tables and columns"

export type TableWithColumns = { table: TableSummary; columns: TableColumn[] }
/** A change's result, with the history entry it appended (what `table.changed` announces). */
export type TableChangeResult<T> = T & { seq: number | null }

/** A table as the wire serves it: the physical name never leaves this package. */
export const publicTable = (table: CatalogTable): TableSummary => {
  const { physical, ...summary } = table
  void physical
  return summary
}

export const publicColumn = (column: TableCatalogColumn): TableColumn => {
  const { physical, ...served } = column
  void physical
  return served
}

const limitsOf = (deps: TeamDataDeps): TableLimits => deps.teamData.settings.limits

const assertProjectReadable = async (viewer: TableViewer, projectId: string): Promise<void> => {
  if (!(await viewer.readsProject(projectId))) {
    throw refuse('not_available', pointer('projectId'), 'That project does not exist or is not available to you.')
  }
}

const assertTableRoom = async (deps: TeamDataDeps, liveTables: number): Promise<void> => {
  const { maxTables } = limitsOf(deps)
  if (liveTables >= maxTables) {
    throw refuse('limit_tables', '', `A team holds at most ${maxTables} tables. Delete one to make another.`)
  }
}

/** `GET /api/v1/tables`: the database's state and the tables the viewer may read. Never creates a database. */
export const listTables = async (deps: TeamDataDeps, viewer: TableViewer): Promise<{
  database: TeamDatabaseWireState; failureCode?: TeamDatabaseFailureCode; tables: TableSummary[]; limits: TableLimits
}> => {
  const status = await getTeamDatabaseStatus(deps.teamData, viewer.teamId)
  if (status.database !== 'ready') return { ...status, tables: [], limits: limitsOf(deps) }
  const tables = await inTeamDatabase(deps, viewer, 'read', async (session) =>
    readableTables(viewer, await selectTables(session.client, { by: 'live' })))
  return { ...status, tables: tables.map(publicTable), limits: limitsOf(deps) }
}

/** One table, its live columns and what the viewer may do with it. */
export const getTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableKeyOrId: string,
): Promise<TableWithColumns & { access: TableAccessDecision }> =>
  inTeamDatabase(deps, viewer, 'read', async (session) => {
    const catalog = await loadReadableTable(session, viewer, tableKeyOrId)
    return { table: publicTable(catalog.table), columns: catalog.columns.map(publicColumn), access: catalog.access }
  })

/** Create a table, and the team's database first when it has none. */
export const createTable = async (
  deps: TeamDataDeps, viewer: TableViewer, request: TableCreateRequest,
): Promise<TableChangeResult<TableWithColumns>> => {
  const projectId = request.projectId ?? null
  if (projectId) await assertProjectReadable(viewer, projectId)
  else if (!(await viewer.readsTeam())) {
    throw refuse('not_available', pointer('projectId'), 'Choose one of your projects for this table.')
  }
  const definitions = request.columns ?? []
  const { maxColumns } = limitsOf(deps)
  if (definitions.length > maxColumns) {
    throw refuse('limit_columns', pointer('columns'), `A table holds at most ${maxColumns} columns.`)
  }
  await ensureTeamDatabase(deps.teamData, viewer.teamId)
  return inTeamDatabase(deps, viewer, 'write', async (session) => {
    const { client } = session
    const at = nowOf(deps)
    const actor = tableActorRef(viewer.actor)
    await assertTeamDatabaseHasRoom(deps.teamData, session, deps.now)
    await lockTableSet(client)
    const keys = await liveTableKeys(client)
    await assertTableRoom(deps, keys.size)
    if (request.key !== undefined && keys.has(request.key)) {
      throw refuse('key_taken', pointer('key'), `Another table of this team is called "${request.key}".`)
    }
    const key = request.key ?? uniqueKey(keyFromName(request.name, 'table'), keys, 'table')
    const id = randomUUID()
    const physical = newTablePhysical()
    await client.query(
      `INSERT INTO td.tables (id, key, name, description, project_id, physical, created_at, created_by,
        updated_at, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $7, $8)`,
      [id, key, request.name, request.description ?? '', projectId, physical, at, actor])
    await createRowTable(client, physical)
    const taken = new Set<string>()
    for (const [index, definition] of definitions.entries()) {
      await insertColumn(client, definition, {
        table: { id, physical }, taken, position: index + 1, liveRows: 0, actor, at,
        path: pointer('columns', index),
      })
    }
    const seq = await appendTableChange(client, { tableId: id, kind: 'table.create', actor: viewer.actor, at })
    const table = await findTable(session, id)
    return { table: publicTable(table), columns: (await selectColumns(client, id)).map(publicColumn), seq }
  })
}

/**
 * Rename, describe, or change who can see a table. Narrowing it to a project
 * the viewer reads, or moving it between such projects, is an ordinary edit;
 * making a project's table the whole team's is a person's who may modify that
 * project.
 */
export const updateTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string, request: TableUpdateRequest,
): Promise<TableChangeResult<TableWithColumns>> =>
  inTeamDatabase(deps, viewer, 'write', async (session) => {
    const { client } = session
    await lockTableSet(client)
    const catalog = await loadReadableTable(session, viewer, tableId)
    const current = catalog.table
    if (request.key !== undefined && request.key !== current.key && (await liveTableKeys(client)).has(request.key)) {
      throw refuse('key_taken', pointer('key'), `Another table of this team is called "${request.key}".`)
    }
    if (request.projectId !== undefined && request.projectId !== current.projectId) {
      if (request.projectId === null) {
        if (!catalog.access.canWidenToTeam) {
          throw refuse('widen_needs_person', pointer('projectId'),
            'Only a person who may change this project can make its table the whole team\'s, in Table settings.')
        }
      } else {
        await assertProjectReadable(viewer, request.projectId)
      }
    }
    const fields = changedFields(
      { name: current.name, key: current.key, description: current.description, projectId: current.projectId },
      { name: request.name, key: request.key, description: request.description, projectId: request.projectId })
    const columns = catalog.columns.map(publicColumn)
    if (Object.keys(fields).length === 0) return { table: publicTable(current), columns, seq: null }
    const at = nowOf(deps)
    const next = {
      name: request.name ?? current.name,
      key: request.key ?? current.key,
      description: request.description ?? current.description,
      projectId: request.projectId === undefined ? current.projectId : request.projectId,
    }
    await client.query(
      `UPDATE td.tables SET name = $2, key = $3, description = $4, project_id = $5, updated_at = $6, updated_by = $7
        WHERE id = $1`,
      [current.id, next.name, next.key, next.description, next.projectId, at, tableActorRef(viewer.actor)])
    const seq = await appendTableChange(client, {
      tableId: current.id, kind: 'table.update', actor: viewer.actor, at, detail: { fields },
    })
    return { table: publicTable(await findTable(session, current.id)), columns, seq }
  })

/** To the bin: restorable for 30 days. */
export const deleteTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string,
): Promise<TableChangeResult<{ table: TableSummary }>> =>
  inTeamDatabase(deps, viewer, 'write', async (session) => {
    const { table } = await loadReadableTable(session, viewer, tableId)
    const at = nowOf(deps)
    const actor = tableActorRef(viewer.actor)
    await session.client.query('UPDATE td.tables SET deleted_at = $2, deleted_by = $3 WHERE id = $1',
      [table.id, at, actor])
    const seq = await appendTableChange(session.client, { tableId: table.id, kind: 'table.delete', actor: viewer.actor,
      at, rowCount: table.rowCount })
    return { table: publicTable(await findTable(session, table.id, { deleted: true })), seq }
  })

/** From the bin. A key another table took meanwhile is made unique again. */
export const restoreTable = async (
  deps: TeamDataDeps, viewer: TableViewer, tableId: string,
): Promise<TableChangeResult<{ table: TableSummary }>> =>
  inTeamDatabase(deps, viewer, 'write', async (session) => {
    const { client } = session
    await lockTableSet(client)
    const table = await loadDeletedReadableTable(session, viewer, tableId)
    const keys = await liveTableKeys(client)
    await assertTableRoom(deps, keys.size)
    const key = uniqueKey(table.key, keys, 'table')
    const at = nowOf(deps)
    await client.query(`UPDATE td.tables SET deleted_at = NULL, deleted_by = NULL, key = $2, updated_at = $3,
      updated_by = $4 WHERE id = $1`, [table.id, key, at, tableActorRef(viewer.actor)])
    const seq = await appendTableChange(client, { tableId: table.id, kind: 'table.restore', actor: viewer.actor, at,
      rowCount: table.rowCount,
      detail: key === table.key ? {} : { fields: { key: { before: table.key, after: key } } } })
    return { table: publicTable(await findTable(session, table.id)), seq }
  })
