import type { ProviderMessage } from '@nessie/runtime'
import { decodeClientsReplyToken } from '@nessie/team-admin'
import { isSecretKey } from '@nessie/mcp-manage'
import { isDeepStrictEqual } from 'node:util'
import { decodeProviderToolArguments, redactDetectedSecrets, ResponsesReplayItemsSchema } from '@nessie/schemas'
import { retainProviderInputComponent } from './execute/provenanced-provider-input.js'

/**
 * Keep detected secrets out of the transcript the loop retains.
 *
 * A tool call's arguments are replayed to the provider on every later turn of
 * the same run, so a credential the model put in one — `http_fetch({ body:
 * 'api_key=…' })` — is re-sent unredacted for the rest of the run even though
 * the surrounding text is masked. Strings are scanned wherever they sit in the
 * argument object.
 *
 * The retained transcript is also what a crash checkpoint persists, so this is
 * what keeps a raw credential out of `run_checkpoints.crash_state` as well.
 */
const redactArgumentStrings = (value: unknown): unknown => {
  if (typeof value === 'string') return redactDetectedSecrets(value)
  if (Array.isArray(value)) return value.map(redactArgumentStrings)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .map(([key, nested]) => {
          // Reply receipts and reference fields are tool inputs in their own
          // right. Their contents still go through the normal value scanner.
          const reference = /(?:refs?|references?)$/i.test(key)
            || (key === 'replyToken' && decodeClientsReplyToken(nested) !== null)
          const credential = isSecretKey(key) || /^(?:pwd|passwd|bearer)$/i.test(key)
          const control = typeof nested === 'boolean' || (typeof nested === 'number' && /tokens$/i.test(key))
          return [key, !reference && !control && credential && nested != null
            ? '[REDACTED]' : redactArgumentStrings(nested)]
        }),
    )
  }
  return value
}

const redactToolCalls = (message: ProviderMessage): ProviderMessage => {
  if (!('toolCalls' in message) || !message.toolCalls) return message
  return {
    ...message,
    toolCalls: message.toolCalls.map((call) => ({
      ...call,
      arguments: redactArgumentStrings(call.arguments) as Record<string, unknown>,
    })),
  } as ProviderMessage
}

const redactReasoning = (message: ProviderMessage): ProviderMessage => {
  // Reasoning is derived from the same tool output the reply is, so a secret
  // a tool surfaced can appear there too — and it is replayed to the provider.
  if (message.role !== 'assistant' || !message.reasoning) return message
  return { ...message, reasoning: redactDetectedSecrets(message.reasoning) }
}

export const redactMessageContent = (message: ProviderMessage): ProviderMessage => {
  const withSafeCalls = redactReasoning(redactToolCalls(message))
  if (message.role === 'assistant' && message.responsesContinuation) {
    const items = ResponsesReplayItemsSchema.parse(JSON.parse(message.responsesContinuation.outputItemsJson))
    const summaries = items.flatMap((item) => item.type === 'reasoning' ? item.summary ?? [] : [])
    const rawContent = items.flatMap((item) => item.type === 'message' ? item.content : [])
      .map((part) => part.type === 'output_text' ? part.text : part.refusal).join('')
    const rawCalls = items.filter((item) => item.type === 'function_call')
    const calls = message.toolCalls ?? []
    if (!isDeepStrictEqual(message.toolCalls, 'toolCalls' in withSafeCalls ? withSafeCalls.toolCalls : undefined)
      || typeof message.content === 'string' && redactDetectedSecrets(message.content) !== message.content
      || rawContent !== (message.content ?? '') || redactDetectedSecrets(rawContent) !== rawContent
      || rawCalls.length !== calls.length || rawCalls.some((item, index) =>
        item.call_id !== calls[index]!.toolCallId || !isDeepStrictEqual(decodeProviderToolArguments(item.arguments),
          calls[index]!.arguments))
      || summaries.some((part) => redactDetectedSecrets(part.text) !== part.text)) {
      // Immutable provider state cannot bypass redaction or be rewritten into a
      // different reasoning/tool turn. Refuse before persisting that transcript.
      throw new Error('RESPONSES_CONTINUATION_REDACTION_REQUIRED')
    }
  }
  if (typeof withSafeCalls.content !== 'string') return retainProviderInputComponent(message, withSafeCalls)
  // Object spread drops the non-enumerable source marker. Redaction changes
  // bytes, not who supplied them; an uncovered input must remain uncovered.
  return retainProviderInputComponent(message, {
    ...withSafeCalls,
    content: redactDetectedSecrets(withSafeCalls.content),
  } as ProviderMessage)
}
