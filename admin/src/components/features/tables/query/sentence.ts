import type {
  TableAggregateResult, TableColumnKind, TableFieldPredicate, TableOrder, TablePredicate, TableQuery, TableScalar,
} from '@nessie/schemas'
import i18n from '../../../../i18n/i18n'
import { formatCell } from '../grid/cell-format'
import { formatCount } from '../present'
import { isNumberKind, isTemporalKind, yesNoWords, type OtherTable, type QueryField } from './fields'
import { groupName, measureOf, type Measure } from './summary'

// The plan read back in one sentence, in the person's language, built from
// the query document alone and from the same words the popovers use: "This
// will count the rows where Category is Food, Town is York and Email is
// filled in." Every phrase is a whole translated sentence part with
// placeholders, joined by the language's own list words; nothing here reads
// what the person typed. docs/plans/2026-11-17-team-databases/interface.md → "4. Ask a question"

/** A run of the sentence; the lead ("This will count the rows") is strong. */
export type SentencePart = { text: string; strong?: boolean }

export type SentenceContext = {
  fields: ReadonlyMap<string, QueryField>
  otherTables: readonly OtherTable[]
  locale: string
}

const t = (key: string, options?: Record<string, unknown>): string => i18n.t(`tablesQuery:${key}`, options)

const list = (items: readonly string[], kind: 'and' | 'or', locale: string): string =>
  new Intl.ListFormat(locale, { type: kind === 'and' ? 'conjunction' : 'disjunction' }).format(items)

const fieldName = (key: string, context: SentenceContext): string => context.fields.get(key)?.name ?? key

/** A compared value in the column's own form: a choice's label, a date as the grid writes it, a figure. */
const valueText = (key: string, value: TableScalar, context: SentenceContext): string => {
  const field = context.fields.get(key)
  return field ? formatCell(field.column, value, context.locale, yesNoWords()) || String(value) : String(value)
}

const tableName = (key: string, context: SentenceContext): string =>
  context.otherTables.find((table) => table.key === key)?.name ?? key

const COMPARISON_WORDS: Record<string, string> = {
  eq: 'is', ne: 'isNot', gt: 'moreThan', gte: 'atLeast', lt: 'lessThan', lte: 'atMost',
}

const leafPhrase = (leaf: TableFieldPredicate, context: SentenceContext): string => {
  const column = fieldName(leaf.field, context)
  const field = context.fields.get(leaf.field)
  const exact = (phrase: string, caseInsensitive?: boolean): string =>
    field?.kind === 'text' && caseInsensitive !== true ? t('sentence.condition.matchCapitals', { condition: phrase })
      : phrase
  switch (leaf.op) {
    case 'eq': case 'ne': case 'gt': case 'gte': case 'lt': case 'lte': {
      if (field?.kind === 'boolean' && typeof leaf.value === 'boolean' && leaf.op === 'eq') {
        return t(`sentence.condition.${leaf.value ? 'isYes' : 'isNo'}`, { column })
      }
      const phrase = t(`sentence.condition.${COMPARISON_WORDS[leaf.op]}`, {
        column, value: valueText(leaf.field, leaf.value, context) })
      return exact(phrase, leaf.caseInsensitive)
    }
    case 'in': case 'notIn': {
      const values = list(leaf.values.map((value) => valueText(leaf.field, value, context)), 'or', context.locale)
      return exact(t(`sentence.condition.${leaf.op === 'in' ? 'isAnyOf' : 'isNoneOf'}`, { column, values }),
        leaf.caseInsensitive)
    }
    case 'contains': case 'startsWith':
      return exact(t(`sentence.condition.${leaf.op}`, { column, value: leaf.value }), leaf.caseInsensitive)
    case 'isNull': return t('sentence.condition.isBlank', { column })
    case 'isNotNull': return t('sentence.condition.isFilledIn', { column })
    case 'inLast': return t(`sentence.condition.inLast_${leaf.unit}`, { column, count: leaf.amount })
    case 'inCurrent': case 'inPrevious': return t(`sentence.condition.${leaf.op}_${leaf.unit}`, { column })
    case 'inTable': case 'notInTable':
      return exact(t(`sentence.condition.${leaf.op}`, { column, table: tableName(leaf.table, context) }),
        leaf.caseInsensitive)
  }
}

type BetweenNode = { kind: 'and'; items: [TableFieldPredicate, TableFieldPredicate] }

const isBetween = (node: TablePredicate): node is BetweenNode => {
  if (node.kind !== 'and' || node.items.length !== 2) return false
  const [first, second] = node.items
  return first?.kind === 'predicate' && second?.kind === 'predicate' && first.op === 'gte' && second.op === 'lte'
    && first.field === second.field
}

/** The phrases of one list of conditions, with "between" said once. */
const phrases = (nodes: readonly TablePredicate[], container: 'and' | 'or', context: SentenceContext): string[] => {
  const out: string[] = []
  for (let index = 0; index < nodes.length; index += 1) {
    const node = nodes[index] as TablePredicate
    const next = nodes[index + 1]
    if (container === 'and' && next && isBetween({ kind: 'and', items: [node, next] })) {
      out.push(betweenPhrase(node as TableFieldPredicate, next as TableFieldPredicate, context))
      index += 1
      continue
    }
    out.push(conditionPhrase(node, context))
  }
  return out
}

const betweenPhrase = (from: TableFieldPredicate, to: TableFieldPredicate, context: SentenceContext): string =>
  t('sentence.condition.between', {
    column: fieldName(from.field, context),
    from: 'value' in from ? valueText(from.field, from.value as TableScalar, context) : '',
    to: 'value' in to ? valueText(to.field, to.value as TableScalar, context) : '',
  })

/** One condition or group of conditions as words. */
export const conditionPhrase = (node: TablePredicate, context: SentenceContext): string => {
  if (node.kind === 'predicate') return leafPhrase(node, context)
  if (node.kind === 'not') return t('sentence.condition.not', { condition: conditionPhrase(node.item, context) })
  if (isBetween(node)) return betweenPhrase(node.items[0], node.items[1], context)
  return t('sentence.condition.group', { conditions: list(phrases(node.items, node.kind, context), node.kind,
    context.locale) })
}

/** The conditions of a whole filter: the root's own items, without brackets. */
export const filterPhrase = (where: TablePredicate, context: SentenceContext): string => {
  if (where.kind === 'and' || where.kind === 'or') {
    if (isBetween(where)) return conditionPhrase(where, context)
    return list(phrases(where.items, where.kind, context), where.kind, context.locale)
  }
  return conditionPhrase(where, context)
}

const measurePhrase = (measure: Measure, context: SentenceContext): string =>
  t(`sentence.measure.${measure.op}`, { column: measure.field ? fieldName(measure.field, context) : '' })

/** The lead: before Run what the query will do ("This will count the rows"), after it what the grid shows. */
const leadOf = (query: TableQuery, context: SentenceContext, tense: 'lead' | 'shown' = 'lead'): string => {
  if (query.mode === 'records') return t(`sentence.${tense}.rows`)
  const measures = query.metrics.map(measureOf)
  if (measures.length === 1 && measures[0]?.op === 'count') return t(`sentence.${tense}.count`)
  const named = query.metrics.map((metric, index) => {
    const measure = measures[index]
    return measure ? measurePhrase(measure, context) : metric.id
  })
  return t(`sentence.${tense}.measures`, { measures: list(named, 'and', context.locale) })
}

const orderPhrase = (order: TableOrder, query: TableQuery, context: SentenceContext): string => {
  if (query.mode === 'aggregate') {
    const dimension = query.dimensions.find((candidate) => (candidate.id ?? candidate.field) === order.by)
    if (dimension) {
      const name = groupName({ field: dimension.field,
        grain: dimension.kind === 'timeBucket' ? dimension.grain : null }, context.fields)
      const kind = context.fields.get(dimension.field)?.kind
      return t(`sentence.order.${sortWords(kind)}_${order.dir}`, { column: name })
    }
    const metric = query.metrics.find((candidate) => candidate.id === order.by)
    const measure = metric ? measureOf(metric) : null
    return t(`sentence.order.number_${order.dir}`,
      { column: measure ? measurePhrase(measure, context) : order.by })
  }
  return t(`sentence.order.${sortWords(context.fields.get(order.by)?.kind)}_${order.dir}`,
    { column: fieldName(order.by, context) })
}

/** Which pair of words a sort uses: A to Z, smallest first, oldest first. */
export const sortWords = (kind: TableColumnKind | undefined): 'text' | 'number' | 'date' =>
  kind && isNumberKind(kind) ? 'number' : kind && isTemporalKind(kind) ? 'date' : 'text'

/** A sentence with a strong part: the lead, or the answer, at the placeholder `{{lead}}`. */
const withStrong = (template: string, options: Record<string, unknown>, strong: string): SentencePart[] => {
  const marker = '\u0000'
  const [before = '', after = ''] = t(template, { ...options, lead: marker }).split(marker)
  return [{ text: before }, { text: strong, strong: true }, { text: after }].filter((part) => part.text !== '')
}

/** What the rest of a query says beyond its filter: the search, the groups and the sort, a sentence each. */
const trailing = (query: TableQuery, context: SentenceContext): SentencePart[] => {
  const sentences: string[] = []
  if (query.search) sentences.push(t('sentence.search', { text: query.search }))
  if (query.mode === 'aggregate' && query.dimensions.length > 0) {
    const groups = query.dimensions.map((dimension) => groupName({ field: dimension.field,
      grain: dimension.kind === 'timeBucket' ? dimension.grain : null }, context.fields))
    sentences.push(t('sentence.groups', { groups: list(groups, 'and', context.locale) }))
  }
  if (query.order?.length) {
    sentences.push(t('sentence.sort', { orders: list(query.order.map((order) => orderPhrase(order, query, context)),
      'and', context.locale) }))
  }
  return sentences.map((text) => ({ text: ` ${text}` }))
}

/**
 * "This will count the rows where …", and what else it does, sentence by
 * sentence; after Run, what the grid now shows: "Showing the rows where …".
 */
export const readBack = (
  query: TableQuery, context: SentenceContext, tense: 'lead' | 'shown' = 'lead',
): SentencePart[] => {
  const lead = leadOf(query, context, tense)
  const main = query.where
    ? withStrong('sentence.where', { conditions: filterPhrase(query.where, context) }, lead)
    : withStrong('sentence.all', {}, lead)
  return [...main, ...trailing(query, context)]
}

/** A count or a total with no grouping answers in the panel; anything else shows in the grid. */
export const answersInPanel = (query: TableQuery): boolean =>
  query.mode === 'aggregate' && query.dimensions.length === 0
  && query.metrics.every((metric) => metric.op === 'count' || metric.op === 'sum')

/** "434 rows where Category is Food …": the answer line that stays after Run. */
export const answerLine = (
  query: TableQuery, result: TableAggregateResult, context: SentenceContext,
): SentencePart[] | null => {
  if (!answersInPanel(query) || query.mode !== 'aggregate') return null
  const group = result.groups[0] ?? {}
  const answers = query.metrics.map((metric) => {
    const value = group[metric.id] ?? null
    const measure = measureOf(metric)
    if (metric.op === 'count') {
      const count = Number(value ?? 0)
      const formatted = formatCount(count)
      return measure?.op === 'filled' && measure.field
        ? t('answer.filled', { count, formatted, column: fieldName(measure.field, context) })
        : t('answer.count', { count, formatted })
    }
    const column = 'field' in metric ? metric.field : ''
    const figure = value === null ? '0' : valueText(column, value as TableScalar, context)
    return t('answer.sum', { value: figure, column: fieldName(column, context) })
  })
  const strong = list(answers, 'and', context.locale)
  const main = query.where
    ? withStrong('answer.where', { conditions: filterPhrase(query.where, context) }, strong)
    : withStrong('answer.all', {}, strong)
  return [...main, ...(query.search ? [{ text: ` ${t('sentence.search', { text: query.search })}` }] : [])]
}

/** The parts as one string, for a screen reader's label and the tests. */
export const plainText = (parts: readonly SentencePart[]): string => parts.map((part) => part.text).join('')
