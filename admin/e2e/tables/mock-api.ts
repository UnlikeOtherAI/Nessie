import {
  TABLE_DEFAULT_LIMITS, TableColumnSchema, type TableColumn, type TableColumnDefinition, type TableColumnUpdate, type TableCreateRequest,
  type TableDetailResponse, type TableListItem, type TableListResponse, type TableQuery, type TableUpdateRequest,
  type TableViewUpdateRequest, type TableWriteRowsRequest,
} from '@nessie/schemas'
import {
  ASHA, DELETED, detailOf, item, MANY, PLAIN, PROJECTS, RETURNING, TABLE_ID, TEAM_RECORD,
} from './mock-data'
import { installQueryApi, type QueryFixtureSwitches } from './mock-query'
import { fixtureRows, installGridApi, servedColumn, type GridFixtureSwitches } from './mock-rows'
import { DELETED_VENUE_IDS, installTransferApi, type TransferFixtureSwitches } from './mock-transfer'

/**
 * `/api/v1/tables` in its own wire shapes, over a stubbed `fetch`, so the real
 * pages are drawn and clicked through without a server. Every switch is in
 * the query string (see `fixture.tsx`). A request with no answer here is
 * refused loudly, so a missing stub shows in the picture.
 */
export type TablesFixtureSwitches = {
  list: 'first' | 'returning' | 'many' | 'creating' | 'failed' | 'firstDeleted'
  failureCode: boolean
  create: 'ok' | 'preparing' | 'unavailable' | 'refused'
  table: 'ok' | 'deleted' | 'missing' | 'error'
  bin: 'some' | 'empty'
  recover: 'none' | 'list' | 'bin' | 'both' | 'table' | 'row' | 'view'
  /** The Venues table holds as many rows as a table may. */
  full: boolean
  /** Every answer waits this long, as a distant server does; 0 answers at once. */
  latency: number
  grid: GridFixtureSwitches
  query: QueryFixtureSwitches
  transfer: TransferFixtureSwitches
}

type Json = Record<string, unknown> | unknown[]
const ok = (data: unknown): Response => new Response(JSON.stringify({ data }), {
  headers: { 'content-type': 'application/json' }, status: 200,
})
const refuse = (status: number, code: string, details?: Json): Response => new Response(JSON.stringify({
  error: { code, message: 'Refused by the Tables fixture', ...(details ? { details } : {}) },
}), { headers: { 'content-type': 'application/json' }, status })

export const installTablesApi = (switches: TablesFixtureSwitches) => {
  const tables = new Map<string, TableListItem>()
  const listed = switches.list === 'many' ? MANY
    : switches.list === 'returning' ? RETURNING : []
  // Direct detail fixtures share the store but don't belong to the list.
  // Created, imported and restored tables do, including the first one back.
  const listIds = new Set(listed.map(table => table.id))
  const putOnList = (table: TableListItem) => {
    tables.set(table.id, table)
    listIds.add(table.id)
  }
  for (const table of [RETURNING[0]!, ...listed, DELETED, PLAIN]) tables.set(table.id, table)
  // A deleted table is read where it stands: the same id, now in the bin.
  if (switches.table === 'deleted') {
    const venues = RETURNING[0]!
    tables.set(venues.id, { ...venues, deletedAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      deletedBy: ASHA.actor, deletedByDisplay: ASHA })
  }
  if (switches.full) {
    const venues = tables.get(TABLE_ID.venues)
    if (venues) tables.set(venues.id, { ...venues, rowCount: TABLE_DEFAULT_LIMITS.maxRows })
  }
  const details = new Map<string, TableDetailResponse>()
  const deleted = switches.transfer.history !== 'off'
    ? DELETED_VENUE_IDS.map((id) => ({ id, version: 2, values: { name: `Former venue ${id}` } })) : []
  const grids = new Map([
    [TABLE_ID.venues, installGridApi(switches.grid, fixtureRows(4_340), deleted)],
    [TABLE_ID.plain, installGridApi(switches.grid, [])],
  ])
  const detail = (id: string): TableDetailResponse | null => {
    const table = tables.get(id)
    if (!table) return null
    const known = details.get(id) ?? detailOf(table)
    const current = { ...known, table }
    details.set(id, current)
    return current
  }
  let creates = 0
  const reads = { list: 0, bin: 0 }
  const mutations: string[] = []
  let detailsRead = 0
  const rowQueries: unknown[] = []
  const updates: TableUpdateRequest[] = []
  const viewUpdates: { viewId: string; update: TableViewUpdateRequest }[] = []
  const query = installQueryApi(switches.query)
  const transfer = installTransferApi(switches.transfer, putOnList)
  // Scout, at work: each announced change ticks Researched on one Venues row first.
  query.installSocket(TABLE_ID.venues, () => {
    const row = grids.get(TABLE_ID.venues)?.rows.find((candidate) => candidate.id === 'r-2')
    if (row) Object.assign(row, { version: row.version + 1, values: { ...row.values,
      researched: row.values.researched !== true } })
  })

  const listResponse = (): TableListResponse => ({
    database: switches.list === 'creating' ? 'creating' : switches.list === 'failed' ? 'failed'
      : switches.list === 'first' && listIds.size === 0 ? 'none' : 'ready',
    ...(switches.list === 'failed' && switches.failureCode ? { failureCode: 'permission' as const } : {}),
    tables: [...tables.values()].filter(table => !table.deletedAt && listIds.has(table.id)),
    limits: TABLE_DEFAULT_LIMITS,
  })

  const answer = (method: string, path: string, body: unknown, search: string): Response => {
    if (method === 'GET' && path === `/api/v1/tables/${TABLE_ID.venues}`) {
      detailsRead += 1
      if (switches.recover === 'table' && detailsRead === 1) return refuse(500, 'internal_error')
    }
    if (method !== 'GET' && (path.startsWith('/api/v1/tables') || path === '/api/v1/knowledge/uploads')) {
      mutations.push(`${method} ${path}`)
    }
    if (method === 'POST' && path === `/api/v1/tables/${TABLE_ID.venues}/query`) {
      rowQueries.push(body)
      if (switches.recover === 'row' && rowQueries.length === 1) return refuse(500, 'internal_error')
    }
    if (method === 'POST' && path === `/api/v1/tables/${TABLE_ID.deleted}/query`) rowQueries.push(body)
    if (method === 'GET' && (path === '/api/v1/tables' || path === '/api/v1/tables/bin')) {
      const key = path === '/api/v1/tables' ? 'list' : 'bin'
      reads[key] += 1
      if (reads[key] === 1 && (switches.recover === key || switches.recover === 'both')) {
        return refuse(500, 'internal_error')
      }
    }
    const moved = transfer.answer(method, path, body, detail, search)
    if (moved) {
      return 'ok' in moved ? ok(moved.ok) : refuse(moved.refuse.status, moved.refuse.code, moved.refuse.details)
    }
    if (path === '/api/v1/tasks/projects') return ok(PROJECTS)
    // Choose from Documents on the import's first step: a team whose Documents hold no space yet.
    if (path === '/api/v1/knowledge/spaces' && method === 'GET') return ok([])
    if (path === '/api/v1/identity/teams') return ok([TEAM_RECORD])
    if (path === '/api/v1/tables' && method === 'GET') return ok(listResponse())
    if (path === '/api/v1/tables' && method === 'POST') {
      creates += 1
      if (switches.create === 'unavailable') return refuse(503, 'database_unavailable')
      if (switches.create === 'refused') return refuse(422, 'limit_tables')
      if (switches.create === 'preparing' && creates < 3) return refuse(409, 'database_being_created')
      const request = body as TableCreateRequest
      const created = item({ id: TABLE_ID.created, key: 'new_table', name: request.name,
        description: request.description ?? '', rows: 0, columns: request.columns?.length ?? 0, by: ASHA, minutes: 0,
        project: request.projectId ? PROJECTS.find((project) => project.id === request.projectId) ?? null : null })
      putOnList(created)
      const columns = (request.columns ?? []).map((definition, index) =>
        TableColumnSchema.parse(servedColumn(definition, index + 1)))
      details.set(created.id, detailOf(created, { columns }))
      grids.set(created.id, installGridApi(switches.grid, []))
      return ok(detail(created.id))
    }
    if (path === '/api/v1/tables/bin' && method === 'GET') {
      // A team that has never made a table has no database, so nothing in its bin, whatever `bin` says.
      const holds = switches.list === 'firstDeleted' || (switches.bin === 'some' && switches.list !== 'first')
      return ok({ deletedTables: holds ? [...tables.values()].filter((table) => table.deletedAt) : [], tables: [] })
    }
    if (path === '/api/v1/tables/bin/empty' && method === 'POST') {
      for (const table of tables.values()) if (table.deletedAt) tables.delete(table.id)
      switches.bin = 'empty'
      return ok({ emptied: true })
    }
    const match = /^\/api\/v1\/tables\/([^/]+)(\/.*)?$/.exec(path)
    if (match) {
      const [, id = '', rest = ''] = match
      if (switches.table === 'missing' && id === TABLE_ID.venues) return refuse(404, 'not_available')
      if (switches.table === 'error' && id === TABLE_ID.venues) return refuse(503, 'database_unavailable')
      const current = detail(id)
      if (!current) return refuse(404, 'not_available')
      const table = current.table
      if (rest === '' && method === 'GET') return ok(current)
      if (rest === '' && method === 'PATCH') {
        const update = body as TableUpdateRequest
        updates.push(update)
        const project = update.projectId === undefined ? table.project
          : PROJECTS.find((candidate) => candidate.id === update.projectId) ?? null
        tables.set(table.id, { ...table, ...(update.name ? { name: update.name } : {}),
          ...(update.description !== undefined ? { description: update.description } : {}),
          projectId: project?.id ?? null, project: project ? { id: project.id, name: project.name } : null })
        return ok(detail(table.id))
      }
      if (rest === '' && method === 'DELETE') {
        tables.set(table.id, { ...table, deletedAt: new Date().toISOString(), deletedBy: ASHA.actor,
          deletedByDisplay: ASHA })
        return ok(detail(table.id))
      }
      if (rest === '/restore' && method === 'POST') {
        if (!table.deletedAt) return refuse(404, 'not_available')
        putOnList({ ...table, deletedAt: null, deletedBy: null, deletedByDisplay: null })
        if (table.id === DELETED.id && !grids.has(table.id)) {
          grids.set(table.id, installGridApi(switches.grid, fixtureRows(table.rowCount)))
        }
        return ok(detail(table.id))
      }
      const viewMatch = /^\/views\/([^/]+)$/.exec(rest)
      if (viewMatch && method === 'PATCH') {
        const update = body as TableViewUpdateRequest
        viewUpdates.push({ viewId: viewMatch[1]!, update })
        if (switches.recover === 'view' && viewUpdates.length === 1) return refuse(503, 'database_unavailable')
        const views = current.views.map((view) => view.id === viewMatch[1] ? { ...view, ...update,
          updatedAt: new Date().toISOString() } : view)
        details.set(table.id, { ...current, views })
        return ok(views.find((view) => view.id === viewMatch[1]))
      }
      const asked = query.answer(current, rest, method, body, (next) => details.set(table.id, next))
      if (asked) {
        return 'ok' in asked ? ok(asked.ok) : refuse(asked.refuse.status, asked.refuse.code, asked.refuse.details)
      }
      const grid = grids.get(table.id)
      if (grid && rest === '/query' && method === 'POST') {
        const result = grid.query(current, body as TableQuery)
        return result.refuse ? refuse(422, result.refuse) : ok(result.data)
      }
      if (grid && rest === '/rows' && method === 'POST') {
        const result = grid.write(body as TableWriteRowsRequest)
        tables.set(table.id, { ...table, rowCount: switches.full ? table.rowCount : result.rowCount })
        return ok(result)
      }
      const shaped = columnRoute(current, rest, method, body)
      if (shaped) return shaped
      if (viewMatch && method === 'DELETE') {
        details.set(table.id, { ...current, views: current.views.filter((view) => view.id !== viewMatch[1]) })
        return ok({ deleted: true })
      }
    }
    throw new Error(`Tables fixture has no answer for ${method} ${path}`)
  }

  /** Adding, changing, removing and reordering columns, with the refusals a column change can meet. */
  const columnRoute = (current: TableDetailResponse, rest: string, method: string, body: unknown): Response | null => {
    const table = current.table
    const save = (columns: TableColumn[]) => {
      details.set(table.id, { ...current, columns })
      return ok(detail(table.id))
    }
    if (rest === '/columns' && method === 'POST') {
      return save([...current.columns, servedColumn(body as TableColumnDefinition,
        current.columns.length + 1) as unknown as TableColumn])
    }
    if (rest === '/columns/order' && method === 'POST') {
      const ids = (body as { columnIds: string[] }).columnIds
      return save(current.columns.map((column) => ({ ...column, position: ids.indexOf(column.id) + 1 })))
    }
    const columnMatch = /^\/columns\/([^/]+)$/.exec(rest)
    if (!columnMatch) return null
    const id = columnMatch[1] ?? ''
    if (method === 'DELETE') {
      return save(current.columns.map((column) => column.id === id
        ? { ...column, removedAt: new Date().toISOString(), removedBy: ASHA.actor } : column))
    }
    if (method === 'PATCH') {
      const update = body as TableColumnUpdate
      const refused = grids.get(table.id)?.columnChange(update)
      if (refused) return refuse(422, refused.refuse, refused.details)
      const change: TableColumnUpdate = { ...update }
      delete change.emptyUnconvertible
      return save(current.columns.map((column) => column.id === id
        ? { ...column, ...change } as TableColumn : column))
    }
    return null
  }

  let writeGate: Promise<void> | undefined
  let heldWrites = 0
  let resumeWrites: (() => void) | undefined
  const original = window.fetch.bind(window)
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(raw, window.location.origin)
    if (!url.pathname.startsWith('/api/')) return original(input, init)
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined
    if (writeGate && init?.method === 'POST' &&
      (url.pathname.endsWith('/rows') || url.pathname === '/api/v1/tables/imports')) {
      heldWrites += 1
      try { await writeGate } finally { heldWrites -= 1 }
    }
    if (switches.latency > 0) await new Promise((resolve) => window.setTimeout(resolve, switches.latency))
    return answer(init?.method ?? 'GET', url.pathname, body, url.search)
  }) as typeof window.fetch
  return {
    creates: () => creates,
    readActivity: () => ({ ...reads, mutations }),
    rowActivity: () => ({ detailsRead, rowQueries, mutations }),
    updates: () => updates,
    viewUpdates: () => viewUpdates,
    remoteRemoveView: (viewId: string) => {
      const current = detail(TABLE_ID.venues)
      if (!current?.views.some(view => view.id === viewId)) throw new Error(`Missing fixture view ${viewId}`)
      details.set(TABLE_ID.venues, { ...current, views: current.views.filter(view => view.id !== viewId) })
    },
    transfer,
    heldWrites: () => heldWrites,
    holdWrites: () => { writeGate = new Promise<void>(resolve => { resumeWrites = resolve }) },
    releaseWrites: () => { resumeWrites?.(); writeGate = undefined },
    /** Another editor acts before this tab's next read or queued write. */
    remoteEdit: (rowId: string, name: string | null) => {
      const rows = grids.get(TABLE_ID.venues)?.rows
      const table = tables.get(TABLE_ID.venues)
      const row = rows?.find(item => item.id === rowId)
      if (!table || !rows || !row) throw new Error(`Missing fixture venue ${rowId}`)
      if (name === null) {
        rows.splice(rows.indexOf(row), 1)
        tables.set(table.id, { ...table, rowCount: rows.length })
      } else {
        row.values = { ...row.values, name }
        row.version += 1
      }
    },
    /** The row writes the grid sent to a table, oldest first, for a journey to check. */
    writes: (tableId: string) => grids.get(tableId)?.writes ?? [],
    row: (tableId: string, rowId: string) => grids.get(tableId)?.rows.find((row) => row.id === rowId) ?? null,
  }
}
