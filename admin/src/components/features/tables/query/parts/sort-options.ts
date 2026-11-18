import type { TableSummaryParts } from '../../query-state'
import { pickableFields, type QueryField } from '../fields'
import { outputName, summaryOutputs } from '../summary'
import type { SortOption } from './SortEditor'

/**
 * What Sort offers: the columns while rows show; while a summary shows, its
 * groups and its measures, named as Summarise names them.
 */
export const sortOptions = (
  fields: ReadonlyMap<string, QueryField>, summary: TableSummaryParts | null,
): SortOption[] => {
  if (!summary) return pickableFields(fields).map((field) => ({ key: field.key, name: field.name, kind: field.kind }))
  return summaryOutputs(summary).map((key) => {
    const dimension = summary.dimensions.find((candidate) => (candidate.id ?? candidate.field) === key)
    const kind = dimension ? fields.get(dimension.field)?.kind ?? 'text' : 'decimal'
    return { key, name: outputName(key, summary, fields) ?? key, kind }
  })
}

/** The keys a sort may still name once the summary is this. */
export const sortableKeys = (fields: ReadonlyMap<string, QueryField>, summary: TableSummaryParts | null): string[] =>
  summary ? summaryOutputs(summary) : [...fields.keys()]
