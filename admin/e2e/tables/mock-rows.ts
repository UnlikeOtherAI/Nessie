import type {
  TableAggregateQuery, TableCellValue, TableColumnDefinition, TableColumnUpdate, TableDetailResponse,
  TableFieldPredicate, TablePredicate, TableQuery, TableRecordsQuery, TableRow, TableWriteRowsRequest,
} from '@nessie/schemas'

// The grid's half of the Tables fixture: rows in invented towns, the query
// document read well enough to page, filter, search, sort, total and group,
// and every row and column write with the refusals the grid must show.

/** What a row or column write meets: accepted, or one of the refusals the grid has to say in words. */
export type GridFixtureSwitches = {
  rows: 'ok' | 'error'
  write: 'ok' | 'conflict' | 'duplicate' | 'invalid' | 'gone' | 'restoreConflict'
  column: 'ok' | 'convert' | 'repeats' | 'blanks'
}

const TOWNS = ['Hollowmere', 'Brackenford', 'Saltwick', 'Fennow Cross']
const NAMES = ['The Copper Kettle', 'Gull & Lantern', 'Ropewalk Hall', 'The Tidemark', 'Quayside Rooms',
  'Old Sail Loft', 'Brine Street Kitchen', 'The Lamplighter']
const CATEGORIES = ['food', 'drink', 'events']

export const fixtureRows = (count: number): TableRow[] => Array.from({ length: count }, (_, index) => ({
  id: `r-${index + 1}`,
  version: 1,
  values: {
    name: `${NAMES[index % NAMES.length]}${index >= NAMES.length ? ` ${Math.floor(index / NAMES.length) + 1}` : ''}`,
    town: TOWNS[index % TOWNS.length] ?? null,
    category: CATEGORIES[index % 3] ?? null,
    email: index % 5 === 0 ? null : `hello${index + 1}@example.test`,
    capacity: 20 + (index * 7) % 180,
    researched: index % 4 === 0,
  },
}))

const text = (value: TableCellValue | undefined): string => String(value ?? '').toLowerCase()

const matches = (row: TableRow, where: TablePredicate | undefined): boolean => {
  if (!where) return true
  if (where.kind === 'and') return where.items.every((item) => matches(row, item))
  if (where.kind === 'or') return where.items.some((item) => matches(row, item))
  if (where.kind === 'not') return !matches(row, where.item)
  const leaf = where as TableFieldPredicate
  const value = leaf.field === 'id' ? row.id : row.values[leaf.field] ?? null
  switch (leaf.op) {
    case 'isNull': return value === null
    case 'isNotNull': return value !== null
    case 'eq': return leaf.caseInsensitive ? text(value) === text(leaf.value) : value === leaf.value
    case 'ne': return value !== leaf.value
    case 'in': return leaf.values.includes(value as never)
    case 'notIn': return !leaf.values.includes(value as never)
    case 'contains': return text(value).includes(text(leaf.value))
    case 'startsWith': return text(value).startsWith(text(leaf.value))
    case 'gt': return Number(value) > Number(leaf.value)
    case 'gte': return value !== null && String(value) >= String(leaf.value)
    case 'lt': return value !== null && String(value) < String(leaf.value)
    case 'lte': return Number(value) <= Number(leaf.value)
    default: return true
  }
}

const searched = (row: TableRow, search: string | undefined): boolean =>
  !search || ['name', 'town', 'email'].some((key) => text(row.values[key]).includes(search.toLowerCase()))

const matching = (rows: readonly TableRow[], query: TableQuery): TableRow[] =>
  rows.filter((row) => matches(row, query.where) && searched(row, query.search))

const metric = (rows: readonly TableRow[], op: string, field?: string, where?: TablePredicate): TableCellValue => {
  const pool = rows.filter((row) => matches(row, where))
  if (op === 'count') return pool.length
  const values = pool.map((row) => row.values[field ?? ''] ?? null).filter((value) => value !== null)
  if (op === 'countDistinct') return new Set(values).size
  const numbers = values.map(Number)
  if (op === 'sum') return numbers.reduce((sum, value) => sum + value, 0)
  if (op === 'avg') return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null
  if (op === 'min') return numbers.length ? Math.min(...numbers) : null
  if (op === 'max') return numbers.length ? Math.max(...numbers) : null
  return null
}

const aggregate = (rows: readonly TableRow[], query: TableAggregateQuery, detail: TableDetailResponse) => {
  const pool = matching(rows, query)
  const keyOf = (row: TableRow) =>
    JSON.stringify(query.dimensions.map((dimension) => row.values[dimension.field] ?? null))
  const groups = new Map<string, TableRow[]>()
  for (const row of pool) groups.set(keyOf(row), [...groups.get(keyOf(row)) ?? [], row])
  if (query.dimensions.length === 0) groups.set('[]', pool)
  const out = [...groups.values()].map((members) => {
    const record: Record<string, TableCellValue> = {}
    for (const dimension of query.dimensions) {
      record[dimension.id ?? dimension.field] = members[0]?.values[dimension.field] ?? null
    }
    for (const entry of query.metrics) {
      record[entry.id] = metric(members, entry.op, 'field' in entry ? entry.field : undefined, entry.where)
    }
    return record
  })
  const columnOf = (key: string) => detail.columns.find((column) => column.key === key)
  return {
    mode: 'aggregate' as const, groups: out.slice(0, query.take), total: out.length, truncated: out.length > query.take,
    anchor: new Date().toISOString(),
    columns: [
      ...query.dimensions.map((dimension) => ({ key: dimension.id ?? dimension.field,
        name: columnOf(dimension.field)?.name ?? dimension.field, kind: columnOf(dimension.field)?.kind ?? 'text',
        source: 'dimension' as const, columnId: columnOf(dimension.field)?.id ?? null })),
      ...query.metrics.map((entry) => ({ key: entry.id, name: entry.op === 'count' ? 'Rows' : entry.id,
        kind: 'integer' as const, source: 'metric' as const, columnId: null })),
    ],
  }
}

const records = (rows: readonly TableRow[], query: TableRecordsQuery, detail: TableDetailResponse) => {
  let pool = matching(rows, query)
  const [order] = query.order ?? []
  if (order) {
    pool = [...pool].sort((a, b) => {
      const left = a.values[order.by] ?? ''
      const right = b.values[order.by] ?? ''
      const sign = order.dir === 'asc' ? 1 : -1
      return typeof left === 'number' && typeof right === 'number' ? (left - right) * sign
        : String(left).localeCompare(String(right)) * sign
    })
  }
  const start = Number(query.cursor ?? 0)
  const page = pool.slice(start, start + query.take)
  const next = start + query.take
  return {
    mode: 'records' as const, rows: page, total: pool.length, anchor: new Date().toISOString(),
    ...(next < pool.length ? { cursor: String(next) } : {}),
    columns: detail.columns.map((column) => ({ key: column.key, name: column.name, kind: column.kind,
      source: 'column' as const, columnId: column.id })),
  }
}

export type GridFixture = ReturnType<typeof installGridApi>

/**
 * The grid's routes on one table: its query, its row writes and its column
 * changes. Answers `null` for a path that is not the grid's.
 */
export const installGridApi = (switches: GridFixtureSwitches, initial: TableRow[], deleted: TableRow[] = []) => {
  const rows = [...initial]
  const removed = new Map(deleted.map((row) => [row.id, row]))
  const writes: TableWriteRowsRequest[] = []
  let nextId = initial.length + 1

  const query = (detail: TableDetailResponse, body: TableQuery): { refuse?: 'query_too_slow'; data?: unknown } => {
    if (switches.rows === 'error') return { refuse: 'query_too_slow' as const }
    if (body.mode === 'aggregate') return { data: aggregate(rows, body, detail) }
    return { data: records(rows, body, detail) }
  }

  const write = (body: TableWriteRowsRequest) => {
    writes.push(body)
    if (body.mode === 'insert') {
      const created = body.rows.map(() => ({ id: `r-${nextId++}`, version: 1, values: {} as TableRow['values'] }))
      rows.push(...created)
      return { outcomes: created.map((row) => ({ id: row.id, status: 'accepted' as const, version: 1, error: null })),
        accepted: created.length, refused: 0, rowCount: rows.length, seq: writes.length }
    }
    if (body.mode === 'update') {
      const outcomes = body.rows.map((change) => {
        const row = rows.find((candidate) => candidate.id === change.id)
        if (!row) return { id: change.id, status: 'refused' as const, version: null, error: refusal('unknown_row') }
        if (switches.write === 'conflict') {
          row.version += 1
          row.values = { ...row.values, name: `${String(row.values.name ?? '')} (Miro's edit)` }
          return { id: row.id, status: 'refused' as const, version: row.version, error: refusal('version_conflict'),
            current: structuredClone(row) }
        }
        if (switches.write === 'duplicate' || switches.write === 'invalid') {
          const code = switches.write === 'duplicate' ? 'duplicate_value' : 'invalid_value'
          return { id: row.id, status: 'refused' as const, version: row.version, error: refusal(code) }
        }
        // As the server does: a write naming a version the row has moved on from is someone else's change first.
        if (change.ifVersion !== undefined && change.ifVersion !== row.version) {
          return { id: row.id, status: 'refused' as const, version: row.version, error: refusal('version_conflict'),
            current: structuredClone(row) }
        }
        row.values = { ...row.values, ...change.values }
        row.version += 1
        return { id: row.id, status: 'accepted' as const, version: row.version, error: null }
      })
      const accepted = outcomes.filter((outcome) => outcome.status === 'accepted').length
      return { outcomes, accepted, refused: outcomes.length - accepted, rowCount: rows.length, seq: writes.length }
    }
    if (body.mode === 'delete' || body.mode === 'restore') {
      const outcomes = body.ids.map((id, index) => {
        if (body.mode === 'delete' && switches.write === 'gone' && id === 'r-1') {
          const missing = rows.findIndex((item) => item.id === id)
          if (missing >= 0) rows.splice(missing, 1)
        }
        const row = body.mode === 'delete' ? rows.find((item) => item.id === id) : removed.get(id)
        if (!row) return { id, status: 'refused' as const, version: null, error: refusal('unknown_row') }
        if (body.mode === 'restore' && switches.write === 'restoreConflict' && index === 0) {
          return { id, status: 'refused' as const, version: null, error: refusal('duplicate_value') }
        }
        row.version += 1
        if (body.mode === 'delete') {
          rows.splice(rows.indexOf(row), 1)
          removed.set(id, row)
        } else {
          removed.delete(id)
          rows.push(row)
        }
        return { id, status: 'accepted' as const, version: row.version, error: null }
      })
      const accepted = outcomes.filter((outcome) => outcome.status === 'accepted').length
      return { outcomes, accepted, refused: outcomes.length - accepted, rowCount: rows.length, seq: writes.length }
    }
    if (body.mode === 'deleteWhere') {
      const gone = rows.filter((row) => matches(row, body.where))
      for (const row of gone) rows.splice(rows.indexOf(row), 1)
      return { outcomes: [], accepted: gone.length, refused: 0, rowCount: rows.length, seq: writes.length }
    }
    return { outcomes: [], accepted: 0, refused: 0, rowCount: rows.length, seq: writes.length }
  }

  /** A column change: the refusals a type change, `unique` and `required` meet, then the change itself. */
  const columnChange = (update: TableColumnUpdate): { refuse: string; details: Record<string, unknown> } | null => {
    if (update.kind && switches.column === 'convert' && !update.emptyUnconvertible) {
      return { refuse: 'unconvertible_values', details: { count: 38, examples: ['about 40', 'n/a', 'tbc'],
        rowIds: ['r-2', 'r-6', 'r-9'] } }
    }
    if (update.unique && switches.column === 'repeats') {
      return { refuse: 'repeated_values', details: { count: 12, examples: ['Hollowmere'], rowIds: ['r-1', 'r-5'] } }
    }
    if (update.required && switches.column === 'blanks') {
      return { refuse: 'empty_required_cells', details: { count: 868, rowIds: ['r-1', 'r-6'] } }
    }
    return null
  }

  return { rows, writes, query, write, columnChange }
}

const refusal = (code: string) => ({ code: code as never, path: '/rows/0', message: 'Refused by the Tables fixture' })

/** A new column, as the server would serve it. */
export const servedColumn = (definition: TableColumnDefinition, position: number) => ({
  id: `7e000000-0000-4000-8000-${String(100 + position).padStart(12, '0')}`,
  key: definition.key
    ?? (definition.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'column'),
  name: definition.name, description: definition.description ?? '', required: definition.required ?? false,
  unique: definition.unique ?? false, position, createdAt: new Date().toISOString(), createdBy: 'user:fixture',
  removedAt: null, removedBy: null, kind: definition.kind,
  options: definition.kind === 'text' ? { format: definition.options?.format ?? 'plain' } : definition.options ?? {},
})
