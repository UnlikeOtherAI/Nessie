import {
  TABLE_FIXED_LIMITS, type TableImport, type TableImportSkippedRow, type TableRefusalCode, type TableRowValues,
} from '@nessie/schemas'

import { lockTableRow, touchTable } from '../catalog/bookkeeping.js'
import {
  inTeamDatabase, loadDeletedReadableTable, loadReadableTable, nowOf,
} from '../catalog/load.js'
import { notAvailable, refuse } from '../catalog/refusal.js'
import { assertTeamDatabaseHasRoom } from '../connections/index.js'
import { isTeamDataRefusal, type TeamDataRefusalError } from '../errors.js'
import { appendTableChange } from '../history/log.js'
import { getTeamDatabaseStatus } from '../placement/index.js'
import { insertRows } from '../rows/by-id.js'
import { tableActorRef, type TableCatalog, type TableViewer, type TeamDataDeps, type TeamDbSession } from '../types.js'
import { cellText, importValue } from './cells.js'
import { dataRows } from './scan.js'
import type { TableImportCell, TableImportSource, TableImportSourceReference } from './source.js'
import { importView, recordProgress, selectImport, type ImportRecord } from './store.js'

// The `team-data.import` job: read the source as a stream and insert 500
// rows a transaction through the row writer's own checks, recording
// `rows_done` in the same transaction. A job that dies is resumed from
// `rows_done` by any worker, and a batch is never inserted twice: a batch
// whose import moved on under it (a second worker got there first) is not
// written. docs/standards/horizontal-scaling/work-durability.md

/** Refusals a later attempt can get past: the queue retries the job. */
const TRANSIENT = new Set<TableRefusalCode>(['database_being_created', 'database_unavailable', 'database_moving', 'busy'])

type Admit = (record: ImportRecord) => Promise<() => Promise<TableViewer>>
type Batch = { number: number; cells: readonly TableImportCell[] }[]

const FINISHED = new Set(['done', 'failed'])

const unknownImport = () => notAvailable()

/** The import and its progress, for a viewer who may read its table. */
export const getImport = async (deps: TeamDataDeps, viewer: TableViewer, importId: string): Promise<TableImport> => {
  const status = await getTeamDatabaseStatus(deps.teamData, viewer.teamId)
  if (status.database !== 'ready') throw unknownImport()
  return inTeamDatabase(deps, viewer, 'read', async (session) => {
    const record = await selectImport(session.client, importId)
    if (!record) throw unknownImport()
    await loadReadableTableOrDeleted(session, viewer, record.tableId)
    return importView(record)
  })
}

/** An import into a table that was deleted since is still readable by whoever may read that table. */
const loadReadableTableOrDeleted = async (session: TeamDbSession, viewer: TableViewer, tableId: string) => {
  try {
    await loadReadableTable(session, viewer, tableId)
  } catch (error) {
    if (!isTeamDataRefusal(error, 'not_available')) throw error
    await loadDeletedReadableTable(session, viewer, tableId)
  }
}

/** Which key of the row a refusal's pointer names (`/rows/3/values/seats` → `seats`). */
const keyOfPath = (path: string): string | null => {
  const match = /\/values\/([^/]+)/.exec(path)
  return match?.[1] ? match[1].replace(/~1/g, '/').replace(/~0/g, '~') : null
}

const mappedColumns = (record: ImportRecord, catalog: TableCatalog) => record.mapping.columns.map((mapped) => {
  const column = catalog.columns.find((candidate) => candidate.id === mapped.columnId)
  if (!column) {
    throw refuse('unknown_column', '', 'A column this import fills was removed. Restore it, or start the import again.')
  }
  return { source: mapped.source, column }
})

/**
 * One batch in one transaction: insert what passes, record what was skipped
 * and how far the import is. Answers false, writing nothing, when the import
 * is no longer where this worker read it.
 */
const commitBatch = async (
  deps: TeamDataDeps, viewer: TableViewer, initial: ImportRecord, expectedDone: number, batch: Batch,
  admission?: () => Promise<TableViewer>,
): Promise<boolean> => inTeamDatabase(deps, viewer, 'write', async (session) => {
  const { client } = session
  // Permanent purge locks the parent table before cascading to its imports.
  await lockTableRow(client, initial.tableId)
  const record = await selectImport(client, initial.id, { lock: true })
  if (!record || record.tableId !== initial.tableId || FINISHED.has(record.state) || record.rowsDone !== expectedDone) {
    return false
  }
  if (admission) viewer = await admission()
  const catalog = await loadReadableTable(session, viewer, record.tableId)
  if (record.execution && record.execution.projectId !== catalog.table.projectId) throw notAvailable()
  const columns = mappedColumns(record, catalog)
  await assertTeamDatabaseHasRoom(deps.teamData, session, deps.now)
  const at = nowOf(deps)
  const actor = tableActorRef(viewer.actor)
  const rows = batch.map((row) => {
    const values: TableRowValues = Object.fromEntries(columns.map(({ source, column }) =>
      [column.key, importValue(column, row.cells[source])]))
    return { values }
  })
  const result = await insertRows({ client, catalog, actor, at },
    { table: catalog.table.key, mode: 'insert', rows }, { maxRows: deps.teamData.settings.limits.maxRows })
  const skipped: TableImportSkippedRow[] = []
  result.outcomes.forEach((outcome, index) => {
    if (outcome.status !== 'refused' || !outcome.error) return
    const key = keyOfPath(outcome.error.path)
    const mapped = columns.find(({ column }) => column.key === key)
    const row = batch[index]
    if (!row) return
    skipped.push({ row: row.number, column: key, reason: outcome.error.code,
      value: mapped ? cellText(row.cells[mapped.source]).slice(0, 500) : null })
  })
  const inserted = result.outcomes.length - skipped.length
  if (inserted > 0) {
    await client.query('UPDATE td.tables SET row_count = $2 WHERE id = $1', [catalog.table.id,
      catalog.table.rowCount + inserted])
    await touchTable(client, catalog.table.id, actor, at, { schema: false })
  }
  const room = TABLE_FIXED_LIMITS.importMaxSkippedRecorded - record.skipped.length
  await recordProgress(client, {
    ...record, state: 'running', rowsDone: record.rowsDone + batch.length,
    rowsSkipped: record.rowsSkipped + skipped.length, skipped: [...record.skipped, ...skipped.slice(0, room)],
  }, at)
  return true
})

/** The import's one history entry, and its end state, under the import's lock. */
const finish = async (
  deps: TeamDataDeps, viewer: TableViewer, initial: ImportRecord, failure: TeamDataRefusalError | null,
  admission?: () => Promise<TableViewer>,
): Promise<void> => inTeamDatabase(deps, viewer, 'write', async ({ client }) => {
  await lockTableRow(client, initial.tableId)
  const record = await selectImport(client, initial.id, { lock: true })
  if (!record || record.tableId !== initial.tableId || FINISHED.has(record.state)) return
  if (admission) viewer = await admission()
  const at = nowOf(deps)
  const inserted = record.rowsDone - record.rowsSkipped
  if (inserted > 0) {
    await appendTableChange(client, { tableId: record.tableId, kind: 'import', actor: viewer.actor, at,
      rowCount: inserted, detail: { importId: record.id } })
  }
  await recordProgress(client, { ...record, state: failure ? 'failed' : 'done', failure: failure?.refusal ?? null }, at)
})

/** Read every row past `rowsDone` and commit them in batches; false when another worker took over. */
const insertAll = async (
  deps: TeamDataDeps, viewer: TableViewer, record: ImportRecord, source: TableImportSource, admit?: Admit,
): Promise<boolean> => {
  let position = 0
  let done = record.rowsDone
  let batch: Batch = []
  for await (const row of dataRows(source, record.source.sheet, record.source.firstRowIsHeadings)) {
    position += 1
    if (position <= done) continue
    batch.push(row)
    if (batch.length < TABLE_FIXED_LIMITS.importBatchRows) continue
    if (!(await commitBatch(deps, viewer, record, done, batch, await admit?.(record)))) return false
    done += batch.length
    batch = []
  }
  if (batch.length > 0) return commitBatch(deps, viewer, record, done, batch, await admit?.(record))
  return true
}

/**
 * Run (or resume) one import as the person who started it. `openSource`
 * opens the bytes the import recorded. A refusal that will not change on a
 * retry (the table is gone, a limit, a file that cannot be read) ends the
 * import as failed; the rows already inserted stay. Anything else is thrown
 * for the queue to retry, and the retry resumes from `rows_done`.
 */
export const runImportJob = async (
  deps: TeamDataDeps, viewer: TableViewer, input: {
    importId: string
    admit?: Admit
    openSource: (reference: TableImportSourceReference) => Promise<TableImportSource>
  },
): Promise<TableImport | null> => {
  const record = await inTeamDatabase(deps, viewer, 'read', ({ client }) => selectImport(client, input.importId))
  if (!record) return null
  if (!FINISHED.has(record.state)) {
    try {
      const initial = await input.admit?.(record)
      if (initial) viewer = await initial()
      const source = await input.openSource(record.source)
      if (await insertAll(deps, viewer, record, source, input.admit)) {
        const final = await input.admit?.(record)
        await finish(deps, viewer, record, null, final)
      }
    } catch (error) {
      if (!isTeamDataRefusal(error) || TRANSIENT.has(error.code)) throw error
      await finish(deps, viewer, record, error)
    }
  }
  return inTeamDatabase(deps, viewer, 'read', async ({ client }) => {
    const latest = await selectImport(client, input.importId)
    return latest ? importView(latest) : null
  })
}
