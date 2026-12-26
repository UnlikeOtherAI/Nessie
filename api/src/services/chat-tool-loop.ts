import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  attributionFromActorContext,
  completeLedgerAttribution,
  contentTextFromOpenAi,
  reasoningTextFromOpenAi,
  recordInferenceUsage,
  type LedgerIdentityService,
  type LedgerInvocation,
  type ModelClient,
} from '@nessie/runtime'
import type { FastifyReply } from 'fastify'
import { API_SECURITY_HEADERS } from '../lib/security-headers.js'

/**
 * A chat that edits what is open beside it: the model is called in-process,
 * its words and tool calls are streamed to the browser as server-sent events,
 * and a call the server answers is fed back for another turn. The
 * Agent Designer's sidebar (`designer.ts`) and the newsletter designer
 * (`newsletter-designer.ts`) are this one loop with their own tools, prompt
 * and answers; neither owns a copy of the stream reader.
 *
 * Events: `reasoning.delta`, `text.delta`, `tool_call.start` / `.delta` /
 * `.done`, `status`, `error`, `done`.
 */

export type ChatLoopMessage = {
  content: string | null
  // The turn's reasoning, sent back under DeepSeek's field name so a provider
  // that refuses a tool round without it (DeepSeek) accepts the next request;
  // the connector strips it for providers that have no such field.
  reasoning_content?: string
  role: 'assistant' | 'system' | 'tool' | 'user'
  tool_call_id?: string
  tool_calls?: Array<{
    id: string
    type: 'function'
    function: { name: string; arguments: string }
  }>
}

export type ChatToolCall = { argsBuffer: string; id: string; name: string }

export type ChatTurn = {
  /** The reasoning the model showed, joined, for replay on the next round. */
  reasoning: string
  /** An empty streamed turn must not leave the person with no visible result. */
  hasText: boolean
  toolCalls: ChatToolCall[]
}

/** Who the model is called for, and what the usage record names. */
export type ChatUsageContext = {
  actorContext: AuthorizedActionContext
  ledgerIdentity: LedgerIdentityService | null
  /** The model the usage records name, resolved once per request. */
  model: string
  /**
   * That model's real completion capacity, resolved with it
   * (`resolveDesignerOutputTokens`); absent when nobody publishes one, and the
   * provider applies its own. A turn carries no ceiling of its own.
   */
  maxOutputTokens?: number
  modelProvider: string
  prisma: PrismaClient
  /** The part of Nessie the usage is attributed to: `designer`, `newsletter-designer`. */
  systemComponent: string
}

type UsageChunk = {
  completion_tokens: number
  prompt_tokens: number
  total_tokens?: number
}

export const writeSseEvent = (
  reply: FastifyReply,
  event: string,
  data: unknown,
): void => {
  reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
}

/**
 * Open the event stream. Writing to `reply.raw` directly bypasses
 * `@fastify/cors`, so the cross-origin allow-origin header must be merged in
 * here (computed by the route).
 */
export const openEventStream = (reply: FastifyReply, corsHeaders: Record<string, string>): void => {
  reply.raw.writeHead(200, {
    ...API_SECURITY_HEADERS,
    ...corsHeaders,
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
    'Content-Type': 'text/event-stream',
    'X-Accel-Buffering': 'no',
  })
  reply.raw.socket?.setNoDelay(true)
}

/** Ledger capture is best-effort and cannot break the SSE stream. */
const recordLedgerUsage = async (
  usageContext: ChatUsageContext,
  usage: UsageChunk,
  latencyMs: number,
): Promise<void> => {
  const ledgerUsage: LedgerInvocation['usage'] = {
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
  }
  if (usage.total_tokens !== undefined) ledgerUsage.totalTokens = usage.total_tokens
  try {
    const attribution = completeLedgerAttribution(
      attributionFromActorContext(usageContext.actorContext, { systemComponent: usageContext.systemComponent }),
    )
    await recordInferenceUsage(usageContext.prisma, {
      attribution,
      invocations: [{
        invocationId: randomUUID(),
        requestId: usageContext.actorContext.actionContext.requestId,
        correlationId: usageContext.actorContext.actionContext.correlationId,
        provider: usageContext.modelProvider,
        model: usageContext.model,
        operationType: 'chat',
        usage: ledgerUsage,
        latencyMs,
      }],
    })
  } catch { /* Keep the SSE response alive. */ }
}

/**
 * Stream a single model turn. Returns collected tool calls (if any)
 * so the caller can execute them and continue the loop. `streams` says which
 * tools' calls the browser is shown as they are written; the rest are the
 * caller's to announce, or to keep to itself.
 */
export const streamModelTurn = async (
  reply: FastifyReply,
  input: {
    messages: ChatLoopMessage[]
    /** The model this turn calls. */
    model: string
    modelClient: ModelClient
    streams: (toolName: string) => boolean
    /** A caller can hold provisional prose until the turn has a visible result. */
    onText?: (content: string) => void
    /** The tools of this turn, as an OpenAI-compatible request declares them. */
    tools: Array<Record<string, unknown>>
    usageContext: ChatUsageContext
  },
): Promise<ChatTurn> => {
  const { messages, model, modelClient, streams, tools, usageContext } = input
  const startedAt = Date.now()
  const response = await modelClient.fetchCompletion(
    {
      model,
      messages,
      tools,
      ...(usageContext.maxOutputTokens === undefined ? {} : { max_completion_tokens: usageContext.maxOutputTokens }),
      stream: true,
      stream_options: { include_usage: true },
    },
    {
      usage: attributionFromActorContext(usageContext.actorContext, {
        systemComponent: usageContext.systemComponent,
      }),
    },
  )

  if (!response.body) {
    throw new Error('The model returned no response body')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let reasoning = ''
  let text = ''
  const toolCalls = new Map<number, ChatToolCall>()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue
        const data = line.slice(6).trim()
        if (data === '[DONE]') {
          // Finalize open tool calls
          for (const [, tc] of toolCalls) {
            try {
              const args = JSON.parse(tc.argsBuffer) as Record<string, unknown>
              if (streams(tc.name)) writeSseEvent(reply, 'tool_call.done', {
                id: tc.id,
                name: tc.name,
                args,
              })
            } catch {
              if (streams(tc.name)) writeSseEvent(reply, 'tool_call.done', {
                id: tc.id,
                name: tc.name,
                args: tc.argsBuffer,
              })
            }
          }
          return { reasoning, hasText: Boolean(text.trim()), toolCalls: Array.from(toolCalls.values()) }
        }

        try {
          const chunk = JSON.parse(data) as {
            choices?: Array<{
              delta?: {
                /** A string, or Mistral's list of typed chunks. */
                content?: unknown
                reasoning_content?: string | null
                reasoning?: string | null
                tool_calls?: Array<{
                  function?: { arguments?: string; name?: string }
                  id?: string
                  index: number
                }>
              }
            }>
            usage?: UsageChunk
          }

          if (chunk.usage) {
            modelClient.usage.record(
              usageContext.model,
              chunk.usage.prompt_tokens,
              chunk.usage.completion_tokens,
            )
            await recordLedgerUsage(
              usageContext,
              chunk.usage,
              Date.now() - startedAt,
            )
          }

          const delta = chunk.choices?.[0]?.delta
          if (!delta) continue

          const reasoningDelta = reasoningTextFromOpenAi(delta)
          if (reasoningDelta) {
            reasoning += reasoningDelta
            writeSseEvent(reply, 'reasoning.delta', { content: reasoningDelta })
          }

          const textDelta = contentTextFromOpenAi(delta)
          if (textDelta) {
            text += textDelta
            if (input.onText) input.onText(textDelta)
            else writeSseEvent(reply, 'text.delta', { content: textDelta })
          }

          if (delta.tool_calls) {
            for (const tc of delta.tool_calls) {
              const idx = tc.index
              let existing = toolCalls.get(idx)

              if (tc.id && tc.function?.name) {
                existing = {
                  argsBuffer: '',
                  id: tc.id,
                  name: tc.function.name,
                }
                toolCalls.set(idx, existing)
                if (streams(tc.function.name)) writeSseEvent(reply, 'tool_call.start', {
                  id: tc.id,
                  name: tc.function.name,
                })
              }

              if (tc.function?.arguments && existing) {
                existing.argsBuffer += tc.function.arguments
                if (streams(existing.name)) writeSseEvent(reply, 'tool_call.delta', {
                  id: existing.id,
                  args: tc.function.arguments,
                })
              }
            }
          }
        } catch {
          // ignore malformed chunks
        }
      }
    }
  } finally {
    reader.releaseLock()
  }

  return { reasoning, hasText: Boolean(text.trim()), toolCalls: Array.from(toolCalls.values()) }
}

/** Rounds in a row that added nothing new before the conversation is ended. */
export const STALLED_ROUNDS = 3

/**
 * The rounds: a turn, then — while every call of it is one the caller answers —
 * the assistant's calls and their answers appended to `messages` for the next
 * turn. Sequential-tool models otherwise stop after their first call. A turn
 * with no calls, or with one the caller will not answer, ends the rounds, and
 * so does a browser that has gone. There is no round count: the loop also ends
 * when `STALLED_ROUNDS` rounds in a row only repeat calls and answers it has
 * already had, and says so (`stalled`).
 */
export const runToolRounds = async (input: {
  messages: ChatLoopMessage[]
  turn: () => Promise<ChatTurn>
  /** Whether every call of the turn is one `answer` answers. */
  answers: (toolCalls: readonly ChatToolCall[]) => boolean
  /** A call's result, as the model reads it. */
  answer: (toolCall: ChatToolCall) => Promise<string>
  /** Nobody is reading any more: the person closed the stream. */
  gone: () => boolean
  /** Discard a provisional turn and try it again; the caller says so only once. */
  retryWithoutCalls?: () => boolean
  /** After a round's calls were answered, before the next turn. */
  afterRound?: () => void
}): Promise<{ stalled: boolean; hasText: boolean }> => {
  let hasText = false
  const seen = new Set<string>()
  let unchanged = 0
  while (!input.gone()) {
    const { reasoning, hasText: turnHasText, toolCalls } = await input.turn()
    if (!toolCalls.length && input.retryWithoutCalls?.()) continue
    hasText ||= turnHasText

    // No tool calls — model is done
    if (toolCalls.length === 0) return { stalled: false, hasText }
    if (!input.answers(toolCalls)) return { stalled: false, hasText }

    // Build assistant message with all tool calls for conversation history
    input.messages.push({
      role: 'assistant',
      content: null,
      ...(reasoning ? { reasoning_content: reasoning } : {}),
      tool_calls: toolCalls.map((tc) => ({
        id: tc.id,
        type: 'function' as const,
        function: { name: tc.name, arguments: tc.argsBuffer },
      })),
    })
    let added = false
    for (const tc of toolCalls) {
      const content = await input.answer(tc)
      input.messages.push({ role: 'tool', content, tool_call_id: tc.id })
      const step = JSON.stringify([tc.name, tc.argsBuffer, content])
      added ||= !seen.has(step)
      seen.add(step)
    }
    unchanged = added ? 0 : unchanged + 1
    if (unchanged >= STALLED_ROUNDS) return { stalled: true, hasText }
    input.afterRound?.()
  }
  return { stalled: false, hasText }
}
