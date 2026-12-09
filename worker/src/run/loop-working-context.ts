import type { ProviderMessage } from '@nessie/runtime'
import type { AgenticLoopInput } from './agentic-loop-types.js'
import type { ExecutedToolResult } from './tool-batch.js'
import { redactMessageContent } from './message-redaction.js'
import { normalizeLegacyCompactionNotes } from './context-compaction.js'
import { groupMessages, trimConversationToFit } from './context-management.js'
import { buildToolImagesMessage } from './tool-images.js'
import { truncateToolResult } from './tool-util.js'
import { saveTurnPreview } from './save-turn.js'
import type { ContextPlan, CompactionGovernor } from './context-window.js'
import { coverCompactedProviderInput, coverProviderInputComponent, deriveProviderInputComponent }
  from './execute/provenanced-provider-input.js'

/** A machine wait captures the settled exchange before its durable continuation can wake. */
export const persistMachineWaitContext = async (input: AgenticLoopInput,
  messages: ProviderMessage[], checkpoint: () => Promise<void>): Promise<void> => {
  if (input.contextController) {
    const prepared = await input.contextController.prepare(messages)
    messages.splice(0, messages.length, ...prepared)
  }
  await checkpoint()
}

/** Transcript transformations stay beside one canonical maintenance adapter. */
export const createLoopTranscript = (input: AgenticLoopInput): ProviderMessage[] => {
  const messages = normalizeLegacyCompactionNotes(
    input.resume?.messages ?? input.initialMessages,
  ).map((message) => {
    const redacted = redactMessageContent(message)
    return input.resume
      ? coverProviderInputComponent(redacted, 'admitted_checkpoint')
      : deriveProviderInputComponent(message, redacted, 'secret_redaction')
  })
  if (!input.resume && input.preparedToolCalls?.length) messages.push(coverProviderInputComponent(
    redactMessageContent({ content: null, role: 'assistant', toolCalls: input.preparedToolCalls }), 'prepared_action'))
  return messages
}

/**
 * Close the call/result/image group before it can be checkpointed or evicted.
 * `[Retained evidence: …]` goes on every run, on the result's first line, so
 * `context_view` and a condensation's bounded preview both see it; the
 * persisted tool_call id only where the worker-report contract cites it. In
 * the save turn a long result shows its handle and a short preview only.
 */
export const appendClosedToolExchange = (messages: ProviderMessage[], toolResults: ExecutedToolResult[],
  options: { toolCallReceipts: boolean; saveTurnPreviewAt?: Date }): void => {
  for (const tr of toolResults) {
      // Single truncation chokepoint: every tool result — builtin, MCP, and
      // `delegate` sub-agent output — is capped here before it enters context.
      // Builtins pre-truncate in `tools.ts` (idempotent: the marker is
      // detected and not re-applied); MCP and delegate results have no other
      // cap, so this is what bounds them (audit F1).
      const output = truncateToolResult(tr.output)
      messages.push(coverProviderInputComponent({
        content: (tr.evidenceRef ? `[Retained evidence: ${tr.evidenceRef}]\n` : '')
          + (tr.evidenceRef && options.saveTurnPreviewAt
            ? saveTurnPreview(output, tr.evidenceRef, options.saveTurnPreviewAt) : output)
          + (options.toolCallReceipts && tr.success && tr.toolCallRecordId
            ? `\n[Persisted successful tool_call id: ${tr.toolCallRecordId}]` : ''),
        role: 'tool',
        toolCallId: tr.toolCallId!,
      }, 'tool_result'))
      tr.acknowledgeDelivery?.()
    }
    // The batch's pictures, as references, in the one turn a provider takes
    // them on. Its bytes are read in only when a provider input is built.
  const toolImages = buildToolImagesMessage(toolResults)
  if (toolImages) messages.push(coverProviderInputComponent(toolImages, 'tool_images'))

}

/** Persist a closed terminal view without a utility call or invented tool result. */
export const persistLoopTerminalContext = async (input: AgenticLoopInput,
  messages: ProviderMessage[], finalText: string): Promise<void> => {
  if (!input.contextController) return
  // Approval/cancellation can stop a batch before all calls dispatch. The
  // separate prepared-action/effect state owns those calls; an open group
  // cannot enter a working manifest as a completed interaction.
  const closed = groupMessages(messages).filter(group => {
    const calls = group[0]?.role === 'assistant' ? group[0].toolCalls ?? [] : []
    return calls.every(call => group.some(message => message.role === 'tool'
      && message.toolCallId === call.toolCallId))
  }).flat()
  const last = closed.at(-1)
  if (finalText && (last?.role !== 'assistant' || last.content !== finalText)) {
    closed.push(coverProviderInputComponent({ role: 'assistant', content: finalText }, 'assistant_output'))
  }
  const capture = input.contextController.captureTerminal ?? input.contextController.prepare
  const prepared = await capture(closed)
  messages.splice(0, messages.length, ...prepared)
}

export const createLoopContextMaintenance = (input: AgenticLoopInput, options: {
  messages: ProviderMessage[]; governor: CompactionGovernor; getPlan: () => ContextPlan;
  recordAttempt: (iteration: number) => void;
  checkpoint: () => Promise<void>;
}) => {
  const { messages, governor: compactionGovernor, getPlan, recordAttempt, checkpoint } = options
  // Fold the elder transcript into a rolling work-state note. Safe here and
  // only here: the previous tool batch has fully settled, so no group is open.
  // When to condense is decided by the caller on the measured request
  // (`loop-context-pressure.ts`). Without a controller, a failed or
  // unavailable compaction degrades to truncation rather than letting the
  // transcript grow into a provider overflow; a controller's maintenance
  // keeps the work log and plan beside its note.
  return async (
    iteration: number,
    targetTokens = getPlan().targetTokens,
  ): Promise<void> => {
    compactionGovernor.recordAttempt(iteration)
    recordAttempt(iteration)
    // Persist before utility work so a crash cannot repeat recovery spending.
    await checkpoint()
    if (input.contextController) {
      const rebuilt = await input.contextController.maintain(messages, targetTokens)
      messages.splice(0, messages.length, ...rebuilt)
      await checkpoint()
      return
    }
    const compacted = input.compactContext
      ? await input
        .compactContext({ messages, targetTokens })
        .catch(() => null)
      : null
    const rebuilt = compacted ?? trimConversationToFit(messages, targetTokens)
    const source = [...messages]
    messages.length = 0
    messages.push(...coverCompactedProviderInput(source, rebuilt))
  }

}
