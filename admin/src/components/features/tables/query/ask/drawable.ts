import type { TableQueryParts } from '../../query-state'
import { filterDraftOf } from '../conditions'
import type { QueryField } from '../fields'
import { summaryDraftOf } from '../summary'

/** Whether the builder can draw these parts: a filter one group deep and a summary in Summarise's words. */
export const builderCanDraw = (parts: TableQueryParts, fields: ReadonlyMap<string, QueryField>, locale: string) =>
  filterDraftOf(parts.where, fields, locale) !== null && summaryDraftOf(parts.summary, true) !== null
