import type { TableFieldPredicate, TablePredicate, TableScalar } from '@nessie/schemas'
import { editText, parseCellInput } from '../grid/cell-format'
import { isNumberKind, isTemporalKind, type QueryField } from './fields'

// The Filter popover's conditions and the predicate they are. A condition is
// one row a person sees: a column, an operator in words, a value. "between"
// is two predicates the popover shows as one; a group is one level of "any
// of these" inside "all of these" (or the other way round).
// docs/plans/2026-11-17-team-databases/interface.md → "Filter, Sort, Columns, Summarise"

export type Match = 'all' | 'any'

export const CONDITION_OPS = [
  'is', 'isNot', 'contains', 'startsWith', 'moreThan', 'atLeast', 'lessThan', 'atMost', 'between',
  'inLast', 'thisWeek', 'thisMonth', 'lastMonth', 'isYes', 'isNo', 'isAnyOf', 'isBlank', 'isFilledIn',
  'inTable', 'notInTable',
] as const
export type ConditionOp = (typeof CONDITION_OPS)[number]

export type Condition = {
  kind: 'condition'
  id: string
  field: string
  op: ConditionOp
  /** The value as a person types it, in the column's own editor text. */
  value: string
  /** The second value of "between". */
  to: string
  /** The choices "is any of" holds, by code. */
  values: string[]
  /** "in the last … days". */
  amount: string
  /** "is in another table's column": that table's key and column key. */
  lookup: { table: string; column: string } | null
  /** Text conditions ignore capitals unless this is ticked. */
  matchCapitals: boolean
}

export type ConditionGroup = { kind: 'group'; id: string; match: Match; conditions: Condition[] }
export type FilterDraft = { match: Match; items: Array<Condition | ConditionGroup> }

export const EMPTY_FILTER: FilterDraft = { match: 'all', items: [] }

let nextId = 0
export const conditionId = (): string => { nextId += 1; return `c${nextId}` }

const COMPARISONS: ConditionOp[] = ['is', 'isNot', 'moreThan', 'atLeast', 'lessThan', 'atMost', 'between']
const LOOKUPS: ConditionOp[] = ['inTable', 'notInTable']

/** The operators a column's type offers, in the order the popover lists them. */
export const opsFor = (field: QueryField): ConditionOp[] => {
  if (field.kind === 'text') return ['is', 'isNot', 'contains', 'startsWith', 'isBlank', 'isFilledIn', ...LOOKUPS]
  if (field.kind === 'boolean') return ['isYes', 'isNo', 'isBlank', ...LOOKUPS]
  if (field.kind === 'enum') return ['is', 'isAnyOf', 'isNot', 'isBlank', ...LOOKUPS]
  if (isTemporalKind(field.kind)) {
    return [...COMPARISONS, 'inLast', 'thisWeek', 'thisMonth', 'lastMonth', 'isBlank', 'isFilledIn', ...LOOKUPS]
  }
  return [...COMPARISONS, 'isBlank', 'isFilledIn', ...LOOKUPS]
}

/** Operators that take a value typed in the column's editor. */
export const takesValue = (op: ConditionOp): boolean =>
  ['is', 'isNot', 'contains', 'startsWith', 'moreThan', 'atLeast', 'lessThan', 'atMost', 'between'].includes(op)

/**
 * Whether a condition shows anything to compare with: a typed value, a number
 * of days, the choices, or another table's column. "is yes", "is blank" and
 * the like do not, so the row ends at its operator.
 */
export const hasValueEditor = (op: ConditionOp, field: Pick<QueryField, 'column'>): boolean =>
  takesValue(op) || op === 'inLast' || op === 'inTable' || op === 'notInTable'
  || (op === 'isAnyOf' && field.column.kind === 'enum')

/** A new condition on a column, with the first operator its type offers. */
export const newCondition = (field: QueryField): Condition => ({
  kind: 'condition', id: conditionId(), field: field.key, op: opsFor(field)[0] ?? 'isBlank', value: '', to: '',
  values: [], amount: '', lookup: null, matchCapitals: false,
})

/** The condition with another operator; what was typed stays when it still fits. */
export const withOp = (condition: Condition, op: ConditionOp): Condition => ({ ...condition, op })

const yesNo = { yes: 'yes', no: 'no' }

/** A typed value as the scalar the column compares with; null while it is empty or does not fit. */
export const scalarOf = (field: QueryField, text: string, locale: string): TableScalar | null => {
  if (field.kind === 'text') return text.trim() === '' ? null : text
  const parsed = parseCellInput(field.column, text, locale, yesNo)
  return parsed.ok && parsed.value !== null ? parsed.value : null
}

/** A leaf from its parts; each call site names the parts its operator takes. */
const leaf = (predicate: { field: string; op: TableFieldPredicate['op'] } & Record<string, unknown>): TablePredicate =>
  ({ kind: 'predicate', ...predicate } as TablePredicate)

const ignoreCapitals = (field: QueryField, condition: Condition): { caseInsensitive?: true } =>
  field.kind === 'text' && !condition.matchCapitals ? { caseInsensitive: true } : {}

/**
 * The predicates one condition is: one, or two for "between". Null while it
 * is not finished — a value still to type, a table still to pick — so the
 * grid shows what the finished conditions match and nothing half-made.
 */
export const conditionPredicates = (
  condition: Condition, fields: ReadonlyMap<string, QueryField>, locale: string,
): TablePredicate[] | null => {
  const field = fields.get(condition.field)
  if (!field) return null
  const key = field.key
  const value = (): TableScalar | null => scalarOf(field, condition.value, locale)
  const compare = (op: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte'): TablePredicate[] | null => {
    const scalar = value()
    return scalar === null ? null : [leaf({ field: key, op, value: scalar, ...ignoreCapitals(field, condition) })]
  }
  switch (condition.op) {
    case 'is': return compare('eq')
    case 'isNot': return compare('ne')
    case 'moreThan': return compare('gt')
    case 'atLeast': return compare('gte')
    case 'lessThan': return compare('lt')
    case 'atMost': return compare('lte')
    case 'between': {
      const from = value()
      const to = scalarOf(field, condition.to, locale)
      if (from === null || to === null) return null
      return [leaf({ field: key, op: 'gte', value: from }), leaf({ field: key, op: 'lte', value: to })]
    }
    case 'contains': case 'startsWith': {
      const text = condition.value
      return text.trim() === '' ? null
        : [leaf({ field: key, op: condition.op, value: text, ...ignoreCapitals(field, condition) })]
    }
    case 'isBlank': return [leaf({ field: key, op: 'isNull' })]
    case 'isFilledIn': return [leaf({ field: key, op: 'isNotNull' })]
    case 'isYes': return [leaf({ field: key, op: 'eq', value: true })]
    case 'isNo': return [leaf({ field: key, op: 'eq', value: false })]
    case 'isAnyOf':
      return condition.values.length === 0 ? null : [leaf({ field: key, op: 'in', values: condition.values })]
    case 'inLast': {
      const amount = Number(condition.amount)
      return Number.isInteger(amount) && amount > 0 ? [leaf({ field: key, op: 'inLast', amount, unit: 'day' })] : null
    }
    case 'thisWeek': return [leaf({ field: key, op: 'inCurrent', unit: 'week' })]
    case 'thisMonth': return [leaf({ field: key, op: 'inCurrent', unit: 'month' })]
    case 'lastMonth': return [leaf({ field: key, op: 'inPrevious', unit: 'month' })]
    case 'inTable': case 'notInTable':
      return condition.lookup ? [leaf({ field: key, op: condition.op, table: condition.lookup.table,
        column: condition.lookup.column, ...ignoreCapitals(field, condition) })] : null
  }
}

/** Items joined by one word; one item is itself, none is nothing. */
const joined = (kind: 'and' | 'or', items: TablePredicate[]): TablePredicate | null => {
  if (items.length === 0) return null
  return items.length === 1 ? items[0] as TablePredicate : { kind, items }
}

const kindOf = (match: Match): 'and' | 'or' => match === 'all' ? 'and' : 'or'

/** One condition's place in a list: "between" joins an "all" list as its two parts, an "any" list as one "and". */
const place = (predicates: TablePredicate[], container: 'and' | 'or'): TablePredicate[] =>
  predicates.length > 1 && container === 'or' ? [{ kind: 'and', items: predicates }] : predicates

/** The filter the conditions are, or null when none is finished. */
export const filterPredicate = (
  draft: FilterDraft, fields: ReadonlyMap<string, QueryField>, locale: string,
): TablePredicate | null => {
  const root = kindOf(draft.match)
  const items = draft.items.flatMap((item): TablePredicate[] => {
    if (item.kind === 'condition') return place(conditionPredicates(item, fields, locale) ?? [], root)
    const inner = kindOf(item.match)
    const group = joined(inner, item.conditions.flatMap((condition) =>
      place(conditionPredicates(condition, fields, locale) ?? [], inner)))
    return group ? [group] : []
  })
  return joined(root, items)
}

const isFieldLeaf = (node: TablePredicate): node is TableFieldPredicate => node.kind === 'predicate'

/** `gte` then `lte` on one number or date column: "between". */
const betweenPair = (
  first: TablePredicate | undefined, second: TablePredicate | undefined, fields: ReadonlyMap<string, QueryField>,
): boolean => {
  if (!first || !second || !isFieldLeaf(first) || !isFieldLeaf(second)) return false
  if (first.op !== 'gte' || second.op !== 'lte' || first.field !== second.field) return false
  const field = fields.get(first.field)
  return Boolean(field && (isNumberKind(field.kind) || isTemporalKind(field.kind)))
}

const textOf = (field: QueryField, value: TableScalar, locale: string): string =>
  editText(field.column, value, locale)

const FROM_OP: Partial<Record<TableFieldPredicate['op'], ConditionOp>> = {
  eq: 'is', ne: 'isNot', gt: 'moreThan', gte: 'atLeast', lt: 'lessThan', lte: 'atMost', contains: 'contains',
  startsWith: 'startsWith', isNull: 'isBlank', isNotNull: 'isFilledIn', in: 'isAnyOf', inTable: 'inTable',
  notInTable: 'notInTable',
}

/** One leaf as a condition; null when the popover has no row for it. */
const leafCondition = (
  node: TableFieldPredicate, fields: ReadonlyMap<string, QueryField>, locale: string,
): Condition | null => {
  const field = fields.get(node.field)
  if (!field) return null
  const base = { ...newCondition(field), matchCapitals: field.kind === 'text' }
  let condition: Condition | null = null
  switch (node.op) {
    case 'eq': case 'ne': case 'gt': case 'gte': case 'lt': case 'lte': {
      if (field.kind === 'boolean' && node.op === 'eq' && typeof node.value === 'boolean') {
        condition = { ...base, op: node.value ? 'isYes' : 'isNo' }
      } else {
        condition = { ...base, op: FROM_OP[node.op] as ConditionOp, value: textOf(field, node.value, locale),
          matchCapitals: field.kind === 'text' && node.caseInsensitive !== true }
      }
      break
    }
    case 'contains': case 'startsWith':
      condition = { ...base, op: node.op, value: node.value, matchCapitals: node.caseInsensitive !== true }
      break
    case 'isNull': case 'isNotNull':
      condition = { ...base, op: FROM_OP[node.op] as ConditionOp }
      break
    case 'in':
      condition = field.kind === 'enum' ? { ...base, op: 'isAnyOf', values: node.values.map(String) } : null
      break
    case 'inLast':
      condition = node.unit === 'day' ? { ...base, op: 'inLast', amount: String(node.amount) } : null
      break
    case 'inCurrent':
      condition = node.unit === 'week' ? { ...base, op: 'thisWeek' }
        : node.unit === 'month' ? { ...base, op: 'thisMonth' } : null
      break
    case 'inPrevious':
      condition = node.unit === 'month' ? { ...base, op: 'lastMonth' } : null
      break
    case 'inTable': case 'notInTable':
      condition = { ...base, op: node.op, lookup: { table: node.table, column: node.column },
        matchCapitals: field.kind === 'text' && node.caseInsensitive !== true }
      break
    default:
      condition = null
  }
  return condition && opsFor(field).includes(condition.op) ? condition : null
}

const betweenCondition = (
  first: TableFieldPredicate, second: TableFieldPredicate, fields: ReadonlyMap<string, QueryField>, locale: string,
): Condition | null => {
  const field = fields.get(first.field)
  if (!field || !('value' in first) || !('value' in second)) return null
  return { ...newCondition(field), op: 'between', value: textOf(field, first.value as TableScalar, locale),
    to: textOf(field, second.value as TableScalar, locale) }
}

/** The conditions of one list, a group's or the root's; null when one of them cannot be drawn. */
const listConditions = (
  nodes: readonly TablePredicate[], container: 'and' | 'or', fields: ReadonlyMap<string, QueryField>, locale: string,
  groups: boolean,
): Array<Condition | ConditionGroup> | null => {
  const out: Array<Condition | ConditionGroup> = []
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index] as TablePredicate
    if (container === 'and' && betweenPair(node, nodes[index + 1], fields)) {
      const condition = betweenCondition(node as TableFieldPredicate, nodes[index + 1] as TableFieldPredicate, fields,
        locale)
      if (!condition) return null
      out.push(condition)
      index += 1
      continue
    }
    if (isFieldLeaf(node)) {
      const condition = leafCondition(node, fields, locale)
      if (!condition) return null
      out.push(condition)
      continue
    }
    if (node.kind === 'not') return null
    if (container === 'or' && node.kind === 'and' && node.items.length === 2
      && betweenPair(node.items[0], node.items[1], fields)) {
      const condition = betweenCondition(node.items[0] as TableFieldPredicate, node.items[1] as TableFieldPredicate,
        fields, locale)
      if (!condition) return null
      out.push(condition)
      continue
    }
    if (!groups) return null
    const inner = listConditions(node.items, node.kind, fields, locale, false)
    if (!inner) return null
    out.push({ kind: 'group', id: conditionId(), match: node.kind === 'and' ? 'all' : 'any',
      conditions: inner as Condition[] })
  }
  return out
}

/**
 * The conditions a filter is, for the popover and the builder; null when the
 * popover cannot draw it — a "not", a group inside a group, an operator it
 * has no words for — and it stays as code.
 */
export const filterDraftOf = (
  where: TablePredicate | null | undefined, fields: ReadonlyMap<string, QueryField>, locale: string,
): FilterDraft | null => {
  if (!where) return EMPTY_FILTER
  if (isFieldLeaf(where)) {
    const condition = leafCondition(where, fields, locale)
    return condition ? { match: 'all', items: [condition] } : null
  }
  if (where.kind === 'not') return null
  const items = listConditions(where.items, where.kind, fields, locale, true)
  return items ? { match: where.kind === 'and' ? 'all' : 'any', items } : null
}
