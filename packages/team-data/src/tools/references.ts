import type { TablePredicate, TableQuery, TableToolCall } from '@nessie/schemas'

// The other tables a call looks into: an `inTable` or `notInTable` filter
// reads which values another table holds, so its rows shape the answer and
// a write by that filter. Each is a read of that table, stamped like one.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "Disclosure"

const lookups = (predicate: TablePredicate | undefined, into: Set<string>): void => {
  if (!predicate) return
  if ('items' in predicate) {
    for (const item of predicate.items) lookups(item, into)
    return
  }
  if ('item' in predicate) {
    lookups(predicate.item, into)
    return
  }
  if (predicate.op === 'inTable' || predicate.op === 'notInTable') into.add(predicate.table)
}

const queryLookups = (query: TableQuery, into: Set<string>): void => {
  lookups(query.where, into)
  if (query.mode === 'aggregate') for (const metric of query.metrics) lookups(metric.where, into)
}

/** The keys of the tables a call's filters look into, besides the one it names. */
export const referencedTableKeys = (call: TableToolCall): string[] => {
  const keys = new Set<string>()
  switch (call.tool) {
    case 'table_query': queryLookups(call.input.query, keys); break
    case 'table_view_save': queryLookups(call.input.query, keys); break
    case 'table_export': if (call.input.query) queryLookups(call.input.query, keys); break
    case 'table_rows_write':
      if (call.input.mode === 'updateWhere' || call.input.mode === 'deleteWhere') lookups(call.input.where, keys)
      break
    default: break
  }
  return [...keys]
}
