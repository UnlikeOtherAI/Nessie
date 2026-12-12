import {
  TABLE_TOOL_INPUT_SCHEMAS, type TableRefusal, type TableToolCall, type TableToolId,
} from '@nessie/schemas'

import { TeamDataRefusalError } from '../errors.js'
import { TableQueryRefusedError } from '../query/refusals.js'

// A tool call's arguments, parsed once by the shared shapes for the agent's
// builtin and the paired program's mirror alike, and every refusal in the one
// shape both answer with. docs/plans/2026-11-17-team-databases/data-and-queries.md → "Refusals"

const pointerOf = (path: readonly (string | number)[]): string =>
  path.map((segment) => `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('')

/** The arguments as the tool's shape reads them, or a refusal naming each part that does not fit. */
export const parseTableToolCall = (tool: TableToolId, args: unknown): TableToolCall => {
  const parsed = TABLE_TOOL_INPUT_SCHEMAS[tool].safeParse(args ?? {})
  if (parsed.success) return { tool, input: parsed.data } as TableToolCall
  throw new TableQueryRefusedError(parsed.error.issues.slice(0, 20).map((issue) => ({
    code: 'invalid_document' as const,
    path: pointerOf(issue.path),
    message: issue.message,
  })))
}

/** Every refusal a team-data error carries, or null for an error that is not a refusal. */
export const tableToolRefusals = (error: unknown): readonly TableRefusal[] | null => {
  if (error instanceof TableQueryRefusedError) return error.refusals
  if (error instanceof TeamDataRefusalError) return [error.refusal]
  return null
}
