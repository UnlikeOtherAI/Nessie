import { TableQuerySchema, type TableFieldPredicate, type TablePredicate, type TableQuery } from '@nessie/schemas'
import type { ZodIssue } from 'zod'
import i18n from '../../../../i18n/i18n'
import { isNumberKind, isTemporalKind, type OtherTable, type QueryField } from './fields'

// Edit as code: the query document as text, checked before it is applied.
// Each problem is one sentence that says what is wrong and what is allowed —
// "There is no column called “emial”. This table has: name, town, email." —
// and a document with any problem does not apply. The server's validator
// still checks whatever runs; this is what a person can fix in the editor.
// docs/plans/2026-11-17-team-databases/interface.md → "4. Ask a question"

export type CodeCheck = { ok: true; query: TableQuery } | { ok: false; problems: string[] }

export type CodeContext = {
  tableKey: string
  fields: ReadonlyMap<string, QueryField>
  otherTables: readonly OtherTable[]
  locale: string
}

const t = (key: string, options?: Record<string, unknown>): string =>
  i18n.t(`tablesQuery:code.problems.${key}`, options)

const listOf = (items: readonly string[], locale: string): string =>
  new Intl.ListFormat(locale, { type: 'conjunction' }).format(items)

/** `/where/items/0/field`, as the editor shows where a problem is. */
const pointer = (path: readonly (string | number)[]): string =>
  path.length === 0 ? '/' : path.map((segment) => `/${String(segment)}`).join('')

const issueSentence = (issue: ZodIssue, locale: string): string => {
  const at = pointer(issue.path)
  switch (issue.code) {
    case 'invalid_union_discriminator':
      return t('oneOf', { at, allowed: listOf(issue.options.map(String), locale) })
    case 'invalid_enum_value':
      return t('oneOf', { at, allowed: listOf(issue.options.map(String), locale) })
    case 'invalid_literal':
      return t('exactly', { at, allowed: String(issue.expected) })
    case 'unrecognized_keys':
      return t('unknownKeys', { at, keys: listOf(issue.keys, locale) })
    case 'invalid_type':
      return issue.received === 'undefined' ? t('missing', { at }) : t('wrongType', { at })
    case 'too_small': return t('tooSmall', { at })
    case 'too_big': return t('tooBig', { at })
    case 'invalid_string': return t('notAKey', { at })
    default: return t('notRight', { at })
  }
}

type FieldUse = { key: string; at: string; use: 'field' | 'text' | 'number' | 'time' | 'lookup' }

/** Every place the document names a field of this table, and what it does there. */
const fieldUses = (query: TableQuery): FieldUse[] => {
  const uses: FieldUse[] = []
  const walk = (node: TablePredicate, at: string) => {
    if (node.kind === 'and' || node.kind === 'or') {
      node.items.forEach((item, index) => walk(item, `${at}/items/${index}`))
      return
    }
    if (node.kind === 'not') { walk(node.item, `${at}/item`); return }
    const leaf = node as TableFieldPredicate
    const use: FieldUse['use'] = leaf.op === 'contains' || leaf.op === 'startsWith' ? 'text'
      : leaf.op === 'inLast' || leaf.op === 'inCurrent' || leaf.op === 'inPrevious' ? 'time'
        : leaf.op === 'inTable' || leaf.op === 'notInTable' ? 'lookup' : 'field'
    uses.push({ key: leaf.field, at: `${at}/field`, use })
  }
  if (query.where) walk(query.where, '/where')
  if (query.mode === 'records') {
    query.select?.forEach((key, index) => uses.push({ key, at: `/select/${index}`, use: 'field' }))
    query.order?.forEach((order, index) => uses.push({ key: order.by, at: `/order/${index}/by`, use: 'field' }))
  } else {
    query.dimensions.forEach((dimension, index) => uses.push({ key: dimension.field, at: `/dimensions/${index}/field`,
      use: dimension.kind === 'timeBucket' ? 'time' : 'field' }))
    query.metrics.forEach((metric, index) => {
      if (metric.op !== 'count') {
        uses.push({ key: metric.field, at: `/metrics/${index}/field`,
          use: metric.op === 'sum' || metric.op === 'avg' ? 'number' : 'field' })
      }
      if (metric.where) walk(metric.where, `/metrics/${index}/where`)
    })
  }
  return uses
}

/** The tables a lookup names, with where. */
const lookups = (query: TableQuery): Array<{ table: string; at: string }> => {
  const out: Array<{ table: string; at: string }> = []
  const walk = (node: TablePredicate, at: string) => {
    if (node.kind === 'and' || node.kind === 'or') {
      node.items.forEach((item, index) => walk(item, `${at}/items/${index}`))
    } else if (node.kind === 'not') {
      walk(node.item, `${at}/item`)
    } else {
      const leaf = node as TableFieldPredicate
      if (leaf.op === 'inTable' || leaf.op === 'notInTable') out.push({ table: leaf.table, at: `${at}/table` })
    }
  }
  if (query.where) walk(query.where, '/where')
  return out
}

const KIND_WORDS: Record<FieldUse['use'], string> = { field: '', text: 'text', number: 'number', time: 'time',
  lookup: '' }

/** What is wrong with a document's fields and tables, in sentences. */
const meaningProblems = (query: TableQuery, context: CodeContext): string[] => {
  const problems: string[] = []
  if (query.from !== context.tableKey) problems.push(t('otherTable', { key: context.tableKey }))
  const keys = [...context.fields.values()].filter((field) => !field.reserved).map((field) => field.key)
  const outputs = query.mode === 'aggregate'
    ? new Set([...query.dimensions.map((dimension) => dimension.id ?? dimension.field),
      ...query.metrics.map((metric) => metric.id)])
    : new Set<string>()
  for (const use of fieldUses(query)) {
    const field = context.fields.get(use.key)
    if (!field) {
      if (use.at.includes('/order/') && outputs.has(use.key)) continue
      problems.push(t('unknownColumn', { at: use.at, key: use.key, columns: listOf(keys, context.locale) }))
      continue
    }
    const wrong = (use.use === 'text' && field.kind !== 'text')
      || (use.use === 'number' && !isNumberKind(field.kind))
      || (use.use === 'time' && !isTemporalKind(field.kind))
    if (wrong) {
      problems.push(t(`needs_${KIND_WORDS[use.use]}`, { at: use.at, column: field.name, key: field.key }))
    }
  }
  for (const lookup of lookups(query)) {
    if (!context.otherTables.some((table) => table.key === lookup.table)) {
      problems.push(t('unknownTable', { at: lookup.at, key: lookup.table,
        tables: listOf(context.otherTables.map((table) => table.key), context.locale) || t('noTables') }))
    }
  }
  return problems
}

/** The editor's text as a query this table can run, or every problem with it. */
export const checkQueryText = (text: string, context: CodeContext): CodeCheck => {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, problems: [t('json')] }
  }
  const shaped = TableQuerySchema.safeParse(parsed)
  if (!shaped.success) {
    return { ok: false, problems: [...new Set(shaped.error.issues.slice(0, 12)
      .map((issue) => issueSentence(issue, context.locale)))] }
  }
  const problems = meaningProblems(shaped.data, context)
  return problems.length > 0 ? { ok: false, problems } : { ok: true, query: shaped.data }
}

/** The text the editor opens with: the document, two spaces deep. */
export const queryText = (query: TableQuery): string => JSON.stringify(query, null, 2)
