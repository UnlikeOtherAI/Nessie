// Queries: the validator, the compiler, the runner and the signed cursor.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "The query document"
export { validateQuery, validatePredicate, dimensionId, metricKind, type QueryValidation } from './validate.js'
export { compileQuery, type CompileQueryContext, type CompiledOutput, type CompiledQuery,
  type RecordsPosition } from './compile.js'
export { compilePredicate, type QueryCompileContext } from './compile-predicate.js'
export { runQuery, type RunQueryContext } from './run.js'
export {
  TABLE_QUERY_CURSOR_MAX_LENGTH,
  TABLE_QUERY_CURSOR_PURPOSE,
  decodeQueryCursor,
  encodeQueryCursor,
  type QueryCursor,
} from './cursor.js'
export { TableQueryRefusedError, pointer as tableQueryPointer } from './refusals.js'
export { fieldKeys as tableFieldKeys, resolveField as resolveTableField, type ResolvedField } from './fields.js'
export { loadTableQueryScope, queryTable, type TableQueryOptions } from './table-query.js'
