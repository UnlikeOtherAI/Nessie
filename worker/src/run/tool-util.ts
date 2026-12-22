import { redactDetectedSecrets } from '@nessie/schemas'
import { ZodError } from 'zod'
import { retainToolOriginalOutput, ToolOriginalEvidenceError } from './tool-original-output.js'
import type { ToolImageRef } from './tool-images.js'

import type { AgenticToolResult, ToolExecutionUsage, AgentCardSuspension } from './tool-types.js'

// --- Tool result size budget -------------------------------------------------
//
// Every tool result the model sees is re-billed on each later iteration, so an
// oversized result is not paid once but once per remaining turn. The caps below
// keep the discovery tools within one order of magnitude of each other: when
// `web_search`/`web_fetch` self-capped at 1,200 chars while a raw `http_fetch`
// body rode the 32,000-char chokepoint, the 26× gap taught the model to reach
// for the bulky tool.

/**
 * Default cap for a "content" tool's result text — `web_search`, `web_fetch`
 * and `document_read` in `content-tools.ts` all truncate through this.
 */
export const MAX_PREVIEW_LENGTH = 4_000

/**
 * Cap for a raw HTTP/API response body (`http_fetch`, and the HTTP transport in
 * `tool-http.ts`). Large enough for a real API payload, small enough that a
 * handful of them cannot dominate the context window.
 */
export const MAX_RAW_BODY_CHARS = 12_000

/** Final chokepoint: applied to every tool result before it enters context. */
export const MAX_TOOL_RESULT_CHARS = 32_000

export const truncate = (value: string, maxLength = MAX_PREVIEW_LENGTH): string => {
  if (value.length > maxLength) retainToolOriginalOutput(value)
  return value.length <= maxLength ? value : `${value.slice(0, maxLength - 1)}…`
}

// The notice describes this cut; text supplied by a tool never proves that a
// previous cut happened. Including the notice in the cap makes repeated cuts
// at the same or a larger cap idempotent without inspecting untrusted content.
const truncationNotice = (removed: number): string => `\n\n[... truncated ${removed} chars ...]\n\n`

// Middle-out: the head carries a result's shape (headers, schema, the first
// records) and the tail carries how it ends (totals, the closing brace, the
// last log lines). A tail-only cut silently discards the second half, which is
// exactly where "did it finish?" lives.
const TRUNCATION_HEAD_SHARE = 0.7

export const truncateToolResult = (
  output: string,
  maxChars = MAX_TOOL_RESULT_CHARS,
): string => {
  // Tool results are both model context and durable ToolCall previews. Apply
  // the structural scanner before either sink, at the same shared chokepoint
  // that already bounds every builtin, MCP and delegated result.
  const redacted = redactDetectedSecrets(output)
  if (redacted.length <= maxChars) return redacted
  retainToolOriginalOutput(redacted)
  // The full input length bounds the notice's digit count. Its actual omitted
  // count can use fewer digits, leaving at most a few unused characters.
  const contentChars = maxChars - truncationNotice(redacted.length).length
  if (contentChars <= 0) return '…'.slice(0, Math.max(0, maxChars))
  const removed = redacted.length - contentChars
  const headChars = Math.floor(contentChars * TRUNCATION_HEAD_SHARE)
  const tailChars = contentChars - headChars
  const head = redacted.slice(0, headChars)
  const tail = tailChars > 0 ? redacted.slice(redacted.length - tailChars) : ''
  return `${head}${truncationNotice(removed)}${tail}`
}

/**
 * Arguments the model can put right from the message alone. The refusal says
 * nothing about whether the tool works, so it is never counted toward switching
 * the tool off for the run (`circuit-breaker.ts`): three documents written in
 * one batch with the text under a wrong name would otherwise end the writing
 * before the model has read a single answer.
 */
export class ToolArgumentsError extends Error {}

/**
 * Run one builtin tool and settle it into an `AgenticToolResult`. A thrown
 * `Error` becomes a failed result carrying its message, which is how every
 * builtin reports a refusal or a bad argument to the model.
 */
export const wrapTool = async (
  inputSummary: string,
  fn: () => Promise<{
    knowledgeDiscovery?: import('./discovery-continuation.js').KnowledgeDiscovery
    connectorUsage?: ToolExecutionUsage
    deliveredToConversation?: boolean
    imageRefs?: ToolImageRef[]
    outputPreview: string
    pendingInput?: AgentCardSuspension
    workReceipts?: import('./execute/run-work-state.js').WorkReceiptDraft[]
  }>,
): Promise<AgenticToolResult> => {
  try {
    const result = await fn()
    return {
      connectorUsage: result.connectorUsage,
      ...(result.knowledgeDiscovery ? { knowledgeDiscovery: result.knowledgeDiscovery } : {}),
      ...(result.deliveredToConversation ? { deliveredToConversation: true } : {}),
      ...(result.imageRefs?.length ? { imageRefs: result.imageRefs } : {}),
      ...(result.workReceipts?.length ? { workReceipts: result.workReceipts } : {}),
      inputSummary,
      output: truncateToolResult(result.outputPreview),
      // Only a successful post may suspend the run: a card nobody can see is
      // not something to wait on.
      ...(result.pendingInput ? { pendingInput: result.pendingInput } : {}),
      success: true,
    }
  } catch (error) {
    if (error instanceof ToolOriginalEvidenceError) throw error
    return {
      ...(error instanceof ZodError ? { failureKind: 'invalid_arguments' as const } : {}),
      ...(error instanceof ToolArgumentsError
        ? { correctable: true as const, failureKind: 'invalid_arguments' as const } : {}),
      inputSummary,
      output: 'Tool error: ' + (error instanceof Error ? error.message : String(error)),
      success: false,
    }
  }
}

const SECRET_KEY_PATTERN =
  new RegExp(
    [
      'api[_-]?key',
      'authorization',
      'bearer',
      'client[_-]?secret',
      'contentBase64',
      'credential',
      'password',
      'private[_-]?key',
      'refresh[_-]?token',
      'secret',
      'token',
    ].join('|'),
    'i',
  )

const REDACTED = '[REDACTED]'

export const redactToolInputValue = (value: unknown, depth = 0): unknown => {
  if (depth > 8) return '[MaxDepth]'
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.map((entry) => redactToolInputValue(entry, depth + 1))
  }

  const out: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    out[key] = SECRET_KEY_PATTERN.test(key)
      ? REDACTED
      : redactToolInputValue(entry, depth + 1)
  }
  return out
}

export const summarizeToolInput = (value: unknown, maxLength = 200): string => {
  try {
    return redactDetectedSecrets(
      JSON.stringify(redactToolInputValue(value)),
    ).slice(0, maxLength)
  } catch {
    return '[Unserializable tool input]'
  }
}

export { stableJsonStringify, hashJsonValue } from '@nessie/runtime'
