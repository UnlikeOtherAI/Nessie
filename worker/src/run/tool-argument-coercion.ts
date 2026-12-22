import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import type { AgenticToolResult } from './tool-types.js'
import { ToolArgumentsError } from './tool-util.js'

export class ToolArgumentShapeError extends Error {
  constructor() { super('Tool arguments must be a complete JSON object.') }
}

/** An invalid envelope is correctable input, never a no-argument invocation. */
export const toolArgumentShapeFailure = (error: unknown): AgenticToolResult | null =>
  error instanceof ToolArgumentShapeError ? {
    correctable: true, failureKind: 'invalid_arguments', inputSummary: '{}', output: error.message, success: false,
  } : null

/**
 * Undo a model's double-encoded tool arguments.
 *
 * Some models emit a nested object or array parameter as a JSON *string* inside
 * the arguments object: `{"dashboardId":"…","definition":"{\"kind\":\"stat\"}"}`
 * rather than `{"dashboardId":"…","definition":{"kind":"stat"}}`. The connector
 * parses the outer JSON (`safeParseJson`), so the outer shape is right and the
 * inner value is still a string — and the tool's own zod parse then refuses it
 * with `Expected object, received string`.
 *
 * It is not random. It tracks the schema: a parameter declared `type: "object"`
 * with no `properties` (or `items: { type: "object" }`) gives the model no
 * structure to emit, so it falls back to serializing. That is why the split the
 * Dashboard Designer reported is so clean — `dashboard_source_import` and
 * `dashboard_create` take only strings and work, while `dashboard_widget_add`,
 * `dashboard_widget_move`, `dashboard_source_probe`, `dashboard_source_create`
 * and `dashboard_presentation_update` take object/array parameters and fail
 * every time. Twenty-seven builtin parameters across the workflow, card, agent
 * and dashboard tools have that shape.
 *
 * Correcting here rather than in each tool keeps it one rule: the declared type
 * is the authority, a value is only ever replaced when the parsed JSON is the
 * kind the schema asked for, and anything else is left exactly as it arrived so
 * the tool's own validation still produces the error a caller should see.
 */

type JsonKind = 'array' | 'object'

const schemaVariants = (schema: unknown): unknown[] => {
  if (!schema || typeof schema !== 'object') return []
  const record = schema as { anyOf?: unknown; oneOf?: unknown }
  return [
    ...(Array.isArray(record.anyOf) ? record.anyOf : []),
    ...(Array.isArray(record.oneOf) ? record.oneOf : []),
  ]
}

const isNullSchema = (schema: unknown): boolean => {
  if (!schema || typeof schema !== 'object') return false
  const record = schema as { const?: unknown; enum?: unknown; type?: unknown }
  if (record.type === 'null' || record.const === null) return true
  if (Array.isArray(record.enum) && record.enum.length === 1 && record.enum[0] === null) return true
  return false
}

const allowsNull = (schema: unknown): boolean => {
  if (!schema || typeof schema !== 'object') return false
  const record = schema as { type?: unknown }
  if (isNullSchema(schema) || (Array.isArray(record.type) && record.type.includes('null'))) return true
  return schemaVariants(schema).some(allowsNull)
}

/**
 * Resolve the single unambiguous non-null branch of a nullable union, or the
 * schema itself when it has no `anyOf`/`oneOf` alternatives. Returns `null` if
 * any non-null alternative is untyped or multiple distinct non-null branches exist.
 */
const resolveSingleBranch = (schema: unknown): Record<string, unknown> | null => {
  if (!schema || typeof schema !== 'object') return null
  const variants = schemaVariants(schema)
  if (!variants.length) return schema as Record<string, unknown>
  const nonNull = variants.filter((variant) => !isNullSchema(variant))
  if (nonNull.length !== 1) return null
  return resolveSingleBranch(nonNull[0])
}

const declaredType = (schema: unknown): string | null => {
  const resolved = resolveSingleBranch(schema)
  if (!resolved) return null
  const type = resolved.type
  if (typeof type === 'string') return type
  if (Array.isArray(type)) {
    const nonNull = type.filter((entry): entry is string => typeof entry === 'string' && entry !== 'null')
    return nonNull.length === 1 ? nonNull[0]! : null
  }
  return null
}

/**
 * Stringified `"null"`/`"None"` may only become JSON `null` when the parameter
 * explicitly permits `null` AND does NOT permit `string` (so valid free-text
 * notes, comments, or opaque string cursors equal to `"None"` or `"null"` are
 * never silently corrupted).
 */
const allowsStringifiedNull = (schema: unknown): boolean => {
  if (!allowsNull(schema)) return false
  const nonNullType = declaredType(schema)
  return nonNullType !== null && nonNullType !== 'string'
}

const coerceScalar = (value: string, want: string | null): unknown => {
  if (want === 'boolean') {
    if (value === 'true') return true
    if (value === 'false') return false
    return undefined
  }
  if (want === 'number' || want === 'integer') {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    const num = Number(trimmed)
    if (!Number.isFinite(num)) return undefined
    if (want === 'integer' && !Number.isInteger(num)) return undefined
    return num
  }
  return undefined
}

const declaredKind = (schema: unknown): JsonKind | null => {
  const type = declaredType(schema)
  return type === 'object' ? 'object' : type === 'array' ? 'array' : null
}

const kindOf = (value: unknown): JsonKind | null => {
  if (Array.isArray(value)) return 'array'
  if (value && typeof value === 'object') return 'object'
  return null
}

/** Parse only when the result is the kind the schema declared. */
const parseAs = (raw: string, want: JsonKind): unknown => {
  const trimmed = raw.trim()
  // Cheap guard so an ordinary string is never handed to JSON.parse.
  const opener = want === 'array' ? '[' : '{'
  if (!trimmed.startsWith(opener)) return undefined
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return kindOf(parsed) === want ? parsed : undefined
  } catch {
    return undefined
  }
}

const coerceItems = (value: unknown[], itemSchema: unknown): unknown[] => {
  const want = declaredKind(itemSchema)
  if (!want) return value
  return value.map((entry) => {
    if (typeof entry !== 'string') return entry
    const parsed = parseAs(entry, want)
    return parsed === undefined ? entry : parsed
  })
}

const declaredProperties = (inputSchema: unknown): Record<string, unknown> | null => {
  const resolved = resolveSingleBranch(inputSchema)
  const properties = resolved?.properties
  return properties && typeof properties === 'object' && !Array.isArray(properties)
    ? properties as Record<string, unknown>
    : null
}

export type ToolArgumentCoercion = {
  /**
   * Only turn strings into the declared `number`, `integer` or `boolean`, and
   * never parse a string into an object or an array. The executor uses it on a
   * local program's own arguments, whose grammar is the program's: the worker
   * shapes a scalar to the type the program advertised and leaves the rest.
   */
  scalarsOnly?: boolean
}

/**
 * The same correction against any JSON Schema, for tools that are not
 * builtins: an executor tool's model-facing schema, or the input schema a local
 * program advertised for one of its tools. Only the schema's top-level
 * `properties` are consulted.
 */
export const coerceToolArgumentsToSchema = (
  inputSchema: unknown,
  args: Record<string, unknown> | string,
  options: ToolArgumentCoercion = {},
): Record<string, unknown> => {
  // The whole arguments object may itself arrive as a JSON-encoded string.
  if (typeof args === 'string') {
    const trimmed = args.trim()
    if (trimmed.startsWith('{')) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          args = parsed as Record<string, unknown>
        }
      } catch { throw new ToolArgumentShapeError() }
    }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new ToolArgumentShapeError()
  }
  const properties = declaredProperties(inputSchema)
  if (!properties) return args

  let corrected: Record<string, unknown> | null = null
  for (const [key, value] of Object.entries(args)) {
    const schema = properties[key]
    const resolvedSchema = resolveSingleBranch(schema)
    const want = options.scalarsOnly ? null : declaredKind(schema)

    let next: unknown = value
    if (typeof value === 'string') {
      if (!options.scalarsOnly && allowsStringifiedNull(schema) && (value === 'null' || value === 'None')) {
        next = null
      } else if (want) {
        const parsed = parseAs(value, want)
        if (parsed !== undefined) next = parsed
      } else {
        // Scalar declared types: "true"/"false" and numeric strings.
        const scalar = coerceScalar(value, declaredType(schema))
        if (scalar !== undefined) next = scalar
      }
    }
    // An array may also arrive as real array of stringified records, which is
    // the same fault one level down.
    if (want === 'array' && Array.isArray(next)) {
      next = coerceItems(next, resolvedSchema?.items)
    }
    // A declared nested object is corrected by its own properties the same
    // way: `limits: { ticketUsd: "20" }` is the scalar fault one level down.
    if (kindOf(next) === 'object' && declaredProperties(schema)) {
      next = coerceToolArgumentsToSchema(resolvedSchema, next as Record<string, unknown>, options)
    }
    if (next !== value) {
      corrected ??= { ...args }
      corrected[key] = next
    }
  }
  return corrected ?? args
}

export const coerceJsonEncodedToolArguments = (
  toolName: string,
  args: Record<string, unknown> | string,
): Record<string, unknown> => coerceToolArgumentsToSchema(
  BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === toolName)?.parameters,
  args,
)

/**
 * Refuses a builtin's call without a field it requires, and says which names it
 * takes. A model that wrote its arguments before it saw the schema (the tool was
 * not loaded yet) guesses a name, `content` for `markdown`, and repeats that
 * guess until an answer names the difference.
 */
export const requireDeclaredArguments = (toolName: string, args: Record<string, unknown>): void => {
  const schema = BUILTIN_TOOL_DEFINITIONS.find((tool) => tool.id === toolName)?.parameters as
    { properties?: Record<string, unknown>; required?: string[] } | undefined
  const missing = (schema?.required ?? []).filter((name) => args[name] === undefined || args[name] === null)
  if (missing.length === 0) return
  const known = Object.keys(schema?.properties ?? {})
  const unknown = Object.keys(args).filter((name) => !known.includes(name))
  throw new ToolArgumentsError(`Missing: ${missing.join(', ')}. `
    + (unknown.length > 0 ? `Not a field of ${toolName}: ${unknown.join(', ')}. ` : '')
    + `It takes: ${known.join(', ')}. Call it again with these names.`)
}
