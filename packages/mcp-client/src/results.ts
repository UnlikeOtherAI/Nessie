import { McpProtocolError } from './errors.js'
import type {
  McpElicitationRequest,
  McpPromptGet,
  McpResourceRead,
  McpTask,
  McpToolResult,
} from './types.js'

/**
 * Wire results reduced to what a caller acts on. The SDK validates each
 * response loosely and passes unknown keys through; these keep the fields a
 * caller needs, and a field is present only when the server sent it
 * well-formed.
 */

const jsonObject = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const jsonObjects = (value: unknown[]): Array<Record<string, unknown>> =>
  value.flatMap((entry) => {
    const object = jsonObject(entry)
    return object ? [object] : []
  })

/** A result's own `_meta`, when it carried one. */
export const resultMeta = (raw: Record<string, unknown>): Record<string, unknown> | null =>
  jsonObject(raw._meta)

/** Only well-formed `elicitation/create` entries; anything else is not a request to answer. */
const normaliseInputRequests = (value: unknown): Record<string, McpElicitationRequest> | null => {
  const entries = Object.entries(jsonObject(value) ?? {}).flatMap(([key, entry]) => {
    const request = jsonObject(entry)
    const params = jsonObject(request?.params)
    return request?.method === 'elicitation/create' && params
      ? [[key, { method: 'elicitation/create' as const, params }] as const]
      : []
  })
  return entries.length > 0 ? Object.fromEntries(entries) : null
}

/**
 * `tools/call` (and `tasks/result`, which answers a call's result): the
 * content, the structured result, the error flag, and — for an MRTR answer
 * (MCP 2026-07-28) — the result type, the elicitations and the opaque state
 * the continuation must echo.
 */
export const normaliseCallResult = (raw: Record<string, unknown>): McpToolResult => {
  const content = Array.isArray(raw.content) ? (raw.content as unknown[]) : []
  const result: McpToolResult = {
    isError: raw.isError === true,
    content,
  }
  if (raw.structuredContent && typeof raw.structuredContent === 'object') {
    result.structuredContent = raw.structuredContent as Record<string, unknown>
  }
  if (raw.resultType === 'complete' || raw.resultType === 'input_required') {
    result.resultType = raw.resultType
  }
  const inputRequests = normaliseInputRequests(raw.inputRequests)
  if (inputRequests) result.inputRequests = inputRequests
  if (typeof raw.requestState === 'string' && raw.requestState.length > 0) {
    result.requestState = raw.requestState
  }
  return result
}

const TASK_STATUSES: ReadonlyArray<McpTask['status']> = [
  'working', 'input_required', 'completed', 'failed', 'cancelled',
]

/** `tasks/get` and `tasks/cancel`: the Task's state. */
export const normaliseTask = (raw: Record<string, unknown>): McpTask => {
  const status = TASK_STATUSES.find((candidate) => candidate === raw.status)
  if (typeof raw.taskId !== 'string' || !status) {
    throw new McpProtocolError('task response did not name a task and its status')
  }
  return {
    taskId: raw.taskId,
    status,
    ttl: typeof raw.ttl === 'number' ? raw.ttl : null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    lastUpdatedAt: typeof raw.lastUpdatedAt === 'string' ? raw.lastUpdatedAt : '',
    ...(typeof raw.pollInterval === 'number' ? { pollInterval: raw.pollInterval } : {}),
    ...(typeof raw.statusMessage === 'string' ? { statusMessage: raw.statusMessage } : {}),
  }
}

export const normaliseResourceRead = (raw: Record<string, unknown>): McpResourceRead => {
  if (!Array.isArray(raw.contents)) {
    throw new McpProtocolError('resources/read response carried no contents array')
  }
  const meta = resultMeta(raw)
  return { contents: jsonObjects(raw.contents), ...(meta ? { meta } : {}) }
}

export const normalisePromptGet = (raw: Record<string, unknown>): McpPromptGet => {
  if (!Array.isArray(raw.messages)) {
    throw new McpProtocolError('prompts/get response carried no messages array')
  }
  const meta = resultMeta(raw)
  return {
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    messages: jsonObjects(raw.messages),
    ...(meta ? { meta } : {}),
  }
}
