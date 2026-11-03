// LOCAL COPY of deep.agent d1's rule contract; delete at the pin bump.
import type { JsonObject } from './types.js'

/**
 * One tool's deterministic rule. It works on a draft copy of the state; the
 * engine keeps the draft only when `commit` is true, so an error branch can
 * never mutate the world unless the pack says it does (an audit counter).
 */
export type ToolRule = (draft: JsonObject, args: JsonObject) => { response: JsonObject; commit: boolean }

export type FixtureRules = Record<string, ToolRule>

export const refuse = (error: string): { response: JsonObject; commit: false } =>
  ({ response: { ok: false, error }, commit: false })

export const record = (state: JsonObject, key: string): JsonObject => {
  const value = state[key]
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as JsonObject
  const created: JsonObject = {}
  state[key] = created
  return created
}

export const text = (args: JsonObject, key: string): string => String(args[key])
