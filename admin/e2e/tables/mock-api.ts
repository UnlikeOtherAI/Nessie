import {
  TABLE_DEFAULT_LIMITS, type TableCreateRequest, type TableDetailResponse, type TableListItem, type TableListResponse,
  type TableUpdateRequest, type TableViewUpdateRequest,
} from '@nessie/schemas'
import {
  ASHA, DELETED, detailOf, item, MANY, PLAIN, PROJECTS, RETURNING, TABLE_ID, TEAM_RECORD,
} from './mock-data'

/**
 * `/api/tables` in its own wire shapes, over a stubbed `fetch`, so the real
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
  for (const table of [RETURNING[0]!, ...listed, DELETED, PLAIN]) tables.set(table.id, table)
  // A deleted table is read where it stands: the same id, now in the bin.
  if (switches.table === 'deleted') {
    const venues = RETURNING[0]!
    tables.set(venues.id, { ...venues, deletedAt: new Date(Date.now() - 5 * 86_400_000).toISOString(),
      deletedBy: ASHA.actor, deletedByDisplay: ASHA })
  }
  const details = new Map<string, TableDetailResponse>()
  const detail = (id: string): TableDetailResponse | null => {
    const table = tables.get(id)
    if (!table) return null
    const known = details.get(id) ?? detailOf(table)
    const current = { ...known, table }
    details.set(id, current)
    return current
  }
  let creates = 0

  const listResponse = (): TableListResponse => ({
    database: switches.list === 'creating' ? 'creating' : switches.list === 'failed' ? 'failed'
      : switches.list === 'first' || switches.list === 'firstDeleted' ? 'none' : 'ready',
    ...(switches.list === 'failed' && switches.failureCode ? { failureCode: 'permission' as const } : {}),
    tables: [...tables.values()].filter((table) => !table.deletedAt && listed.some((entry) => entry.id === table.id)
      || (!table.deletedAt && table.id === TABLE_ID.created)),
    limits: TABLE_DEFAULT_LIMITS,
  })

  const answer = (method: string, path: string, body: unknown): Response => {
    if (path === '/api/projects') return ok(PROJECTS)
    if (path === '/api/teams') return ok([TEAM_RECORD])
    if (path === '/api/tables' && method === 'GET') return ok(listResponse())
    if (path === '/api/tables' && method === 'POST') {
      creates += 1
      if (switches.create === 'unavailable') return refuse(503, 'database_unavailable')
      if (switches.create === 'refused') return refuse(422, 'limit_tables')
      if (switches.create === 'preparing' && creates < 3) return refuse(409, 'database_being_created')
      const request = body as TableCreateRequest
      const created = item({ id: TABLE_ID.created, key: 'new_table', name: request.name,
        description: request.description ?? '', rows: 0, columns: request.columns?.length ?? 0, by: ASHA, minutes: 0,
        project: request.projectId ? PROJECTS.find((project) => project.id === request.projectId) ?? null : null })
      tables.set(created.id, created)
      return ok(detail(created.id))
    }
    if (path === '/api/tables/bin' && method === 'GET') {
      return ok({ deletedTables: switches.bin === 'some' || switches.list === 'firstDeleted'
        ? [...tables.values()].filter((table) => table.deletedAt) : [], tables: [] })
    }
    if (path === '/api/tables/bin/empty' && method === 'POST') {
      for (const table of tables.values()) if (table.deletedAt) tables.delete(table.id)
      switches.bin = 'empty'
      return ok({ emptied: true })
    }
    const match = /^\/api\/tables\/([^/]+)(\/.*)?$/.exec(path)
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
        tables.set(table.id, { ...table, deletedAt: null, deletedBy: null, deletedByDisplay: null })
        return ok(detail(table.id))
      }
      const viewMatch = /^\/views\/([^/]+)$/.exec(rest)
      if (viewMatch && method === 'PATCH') {
        const update = body as TableViewUpdateRequest
        const views = current.views.map((view) => view.id === viewMatch[1] ? { ...view, ...update,
          updatedAt: new Date().toISOString() } : view)
        details.set(table.id, { ...current, views })
        return ok(views.find((view) => view.id === viewMatch[1]))
      }
      if (viewMatch && method === 'DELETE') {
        details.set(table.id, { ...current, views: current.views.filter((view) => view.id !== viewMatch[1]) })
        return ok({ deleted: true })
      }
    }
    throw new Error(`Tables fixture has no answer for ${method} ${path}`)
  }

  const original = window.fetch.bind(window)
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const url = new URL(raw, window.location.origin)
    if (!url.pathname.startsWith('/api/')) return original(input, init)
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as unknown : undefined
    return answer(init?.method ?? 'GET', url.pathname, body)
  }) as typeof window.fetch
  return { creates: () => creates }
}
