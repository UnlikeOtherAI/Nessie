import {
  TABLE_COMPARISON_OPS,
  TABLE_LOOKUP_OPS,
  TABLE_NULL_OPS,
  TABLE_RELATIVE_TIME_OPS,
  TABLE_SET_OPS,
  TABLE_TEXT_OPS,
  type TableColumnKind,
  type TableFieldPredicate,
  type TableHaving,
  type TableHavingLeaf,
  type TablePredicate,
  type TableRefusal,
  type TableScalar,
} from '@nessie/schemas'

import type { TableCatalog } from '../types.js'
import { fieldKeys, isTemporal, isTextLike, resolveField, type ResolvedField } from './fields.js'
import { kindWords, refusal, valueSuitsKind, type Path } from './refusals.js'

// The rules a predicate tree must keep against a table's live columns, each
// refused at its JSON pointer. Pure: no clock, no database.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"

/** The table a query reads and the other tables of the team the caller may read, by key. */
export type PredicateScope = {
  catalog: TableCatalog
  others: ReadonlyMap<string, TableCatalog>
}

/** The operators a field of this kind takes, in the order a refusal lists them. */
export const operatorsFor = (kind: TableColumnKind): string[] => [
  ...(kind === 'boolean' ? ['eq', 'ne'] : TABLE_COMPARISON_OPS),
  ...TABLE_SET_OPS,
  ...TABLE_NULL_OPS,
  ...(kind === 'text' ? TABLE_TEXT_OPS : []),
  ...(isTemporal(kind) ? TABLE_RELATIVE_TIME_OPS : []),
  ...TABLE_LOOKUP_OPS,
]

const ORDERING_OPS = new Set<string>(['lt', 'lte', 'gt', 'gte'])

/** The table a lookup names: this one or another the caller may read. */
export const lookupTable = (scope: PredicateScope, key: string): TableCatalog | null =>
  key === scope.catalog.table.key ? scope.catalog : scope.others.get(key) ?? null

export const unknownField = (catalog: TableCatalog, key: string, path: Path): TableRefusal =>
  refusal('unknown_field', path, `"${key}" is not a column of the table "${catalog.table.key}". `
    + 'Name one of its column keys or reserved keys.', fieldKeys(catalog))

const operatorRefused = (field: ResolvedField, op: string, path: Path): TableRefusal =>
  refusal('operator_not_allowed', [...path, 'op'],
    `"${op}" does not apply to "${field.key}", which holds ${kindWords(field.kind)}.`, operatorsFor(field.kind))

const checkValue = (field: ResolvedField, value: TableScalar, path: Path, out: TableRefusal[]): void => {
  if (!valueSuitsKind(field.kind, value)) {
    out.push(refusal('kind_mismatch', path, `"${field.key}" holds ${kindWords(field.kind)}; compare it with one.`))
    return
  }
  if (field.source === 'column' && field.column.kind === 'enum') {
    const codes = field.column.options.choices.map((choice) => choice.code)
    if (!codes.includes(value as string)) {
      out.push(refusal('unknown_choice', path,
        `"${field.key}" is a choice column; compare it with one of its choice codes, not a label.`, codes))
    }
  }
}

const checkCaseInsensitive = (
  field: ResolvedField, caseInsensitive: boolean | undefined, path: Path, out: TableRefusal[],
): void => {
  if (caseInsensitive && !isTextLike(field.kind)) {
    out.push(refusal('operator_not_allowed', [...path, 'caseInsensitive'],
      `"caseInsensitive" applies to text only, and "${field.key}" holds ${kindWords(field.kind)}.`))
  }
}

const checkLeaf = (leaf: TableFieldPredicate, scope: PredicateScope, path: Path, out: TableRefusal[]): void => {
  const field = resolveField(scope.catalog, leaf.field)
  if (!field) {
    out.push(unknownField(scope.catalog, leaf.field, [...path, 'field']))
    return
  }
  switch (leaf.op) {
    case 'eq': case 'ne': case 'lt': case 'lte': case 'gt': case 'gte':
      if (field.kind === 'boolean' && ORDERING_OPS.has(leaf.op)) out.push(operatorRefused(field, leaf.op, path))
      else checkValue(field, leaf.value, [...path, 'value'], out)
      checkCaseInsensitive(field, leaf.caseInsensitive, path, out)
      return
    case 'in': case 'notIn':
      leaf.values.forEach((value, index) => checkValue(field, value, [...path, 'values', index], out))
      checkCaseInsensitive(field, leaf.caseInsensitive, path, out)
      return
    case 'isNull': case 'isNotNull':
      return
    case 'contains': case 'startsWith':
      if (field.kind !== 'text') out.push(operatorRefused(field, leaf.op, path))
      return
    case 'inLast': case 'inCurrent': case 'inPrevious':
      if (!isTemporal(field.kind)) out.push(operatorRefused(field, leaf.op, path))
      return
    case 'inTable': case 'notInTable':
      checkLookup(leaf, field, scope, path, out)
      checkCaseInsensitive(field, leaf.caseInsensitive, path, out)
  }
}

const checkLookup = (
  leaf: Extract<TableFieldPredicate, { op: 'inTable' | 'notInTable' }>,
  field: ResolvedField, scope: PredicateScope, path: Path, out: TableRefusal[],
): void => {
  const other = lookupTable(scope, leaf.table)
  if (!other) {
    const keys = [scope.catalog.table.key, ...[...scope.others.keys()].sort()]
    out.push(refusal('unknown_table', [...path, 'table'],
      `There is no table "${leaf.table}" you can read in this team. Name one of these tables.`, keys))
    return
  }
  const column = resolveField(other, leaf.column)
  if (!column) {
    out.push(unknownField(other, leaf.column, [...path, 'column']))
    return
  }
  if (column.kind !== field.kind) {
    out.push(refusal('kind_mismatch', [...path, 'column'], `"${leaf.table}.${leaf.column}" holds `
      + `${kindWords(column.kind)} and "${field.key}" holds ${kindWords(field.kind)}; both must hold the same kind.`))
  }
}

/** Every refusal a predicate tree earns, in document order. */
export const checkPredicate = (
  predicate: TablePredicate, scope: PredicateScope, path: Path, out: TableRefusal[],
): void => {
  if (predicate.kind === 'and' || predicate.kind === 'or') {
    predicate.items.forEach((item, index) => checkPredicate(item, scope, [...path, 'items', index], out))
  } else if (predicate.kind === 'not') {
    checkPredicate(predicate.item, scope, [...path, 'item'], out)
  } else {
    checkLeaf(predicate, scope, path, out)
  }
}

const checkHavingLeaf = (
  leaf: TableHavingLeaf, metrics: ReadonlyMap<string, TableColumnKind>, path: Path, out: TableRefusal[],
): void => {
  const kind = metrics.get(leaf.metric)
  if (!kind) {
    out.push(refusal('unknown_field', [...path, 'metric'],
      `"${leaf.metric}" is not one of this query's metrics. "having" compares metrics by their id.`,
      [...metrics.keys()]))
    return
  }
  if (leaf.op === 'isNull' || leaf.op === 'isNotNull') return
  if (leaf.op === 'in' || leaf.op === 'notIn') {
    leaf.values.forEach((value, index) => {
      if (!valueSuitsKind(kind, value)) {
        out.push(refusal('kind_mismatch', [...path, 'values', index],
          `"${leaf.metric}" is ${kindWords(kind)}; compare it with one.`))
      }
    })
    return
  }
  if (!valueSuitsKind(kind, leaf.value)) {
    out.push(refusal('kind_mismatch', [...path, 'value'],
      `"${leaf.metric}" is ${kindWords(kind)}; compare it with one.`))
  }
}

/** Every refusal a `having` tree earns; its leaves name metric ids, whose result kinds are given. */
export const checkHaving = (
  having: TableHaving, metrics: ReadonlyMap<string, TableColumnKind>, path: Path, out: TableRefusal[],
): void => {
  if (having.kind === 'and' || having.kind === 'or') {
    having.items.forEach((item, index) => checkHaving(item, metrics, [...path, 'items', index], out))
  } else if (having.kind === 'not') {
    checkHaving(having.item, metrics, [...path, 'item'], out)
  } else {
    checkHavingLeaf(having, metrics, path, out)
  }
}
