import type { InferenceResult, InvocationRecord, ProviderMessage } from '@nessie/runtime'
import { redactDetectedSecrets } from '@nessie/schemas'
import type { AgenticLoopInput, LoopResult } from './agentic-loop-types.js'
import {
  advanceOutputFinalization, outputFinalizationInstruction, outputFinalizationTerminalText,
  type OutputFinalizationState,
} from './output-finalization.js'
import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'
import { redactMessageContent } from './message-redaction.js'
import { CompletionReviewFormatError, type FollowUpDecision } from './follow-up-review.js'

type CompletionOutcome =
  | { kind: 'tools' | 'continue' }
  | { kind: 'cancelled' }
  | { kind: 'finish'; text: string; incompleteReason?: LoopResult['incompleteReason'] }

/**
 * How many reviews in a row may send a run back when it answers again without
 * calling a tool. On production in the fortnight to 11 November 2026 the
 * longest streak that went on to do work was four reviews; past this limit the
 * next answer is published as it stands.
 */
export const MAX_REVIEWS_WITHOUT_WORK = 4

/**
 * Total completion-review rejections allowed across one run, even when tool
 * calls happen between rejections (and across crash checkpoints via
 * `followUpAttempts`). Without a total cap, a reviewer bouncing a quiet
 * check-back run into 1–2 tool calls per round reset `withoutWork` every turn
 * and looped up to 17 times in one run.
 */
export const MAX_COMPLETION_REVIEWS_PER_RUN = 5

/** The completion boundary: provider recovery first, then semantic completion review. */
export const resolveLoopCompletion = async (input: {
  allInvocations: InvocationRecord[]
  cancelled: () => Promise<boolean>
  deliveredToConversation: boolean
  /** `attempts` is every review that sent the run back; `withoutWork` those in a row with no tool call since. */
  followUp: { attempts: number; withoutWork: number }
  lastAssistantText: string
  messages: ProviderMessage[]
  outputFinalization: OutputFinalizationState
  result: InferenceResult
  reviewCompletion?: AgenticLoopInput['reviewCompletion']
  safeOutputText: string
  steeringWaiting?: () => Promise<boolean>
  appendArrivals?: () => Promise<boolean>
}): Promise<CompletionOutcome> => {
  const { messages, outputFinalization, result, safeOutputText } = input
  const appendAnswer = (): void => {
    messages.push(coverProviderInputComponent(redactMessageContent({
      role: 'assistant', content: safeOutputText || null,
      ...(result.reasoningText ? { reasoning: result.reasoningText } : {}),
      ...(result.responsesContinuation ? { responsesContinuation: result.responsesContinuation } : {}),
    }), 'assistant_output'))
  }
  const instruction = (content: string): void => {
    messages.push(coverProviderInputComponent({ role: 'system', content }, 'loop_instruction'))
  }
  const finalization = advanceOutputFinalization(outputFinalization, {
    deliveredToConversation: input.deliveredToConversation, finishReason: result.finishReason,
    outputText: safeOutputText, toolCalls: result.toolCalls,
  })
  if (finalization?.kind === 'recover') {
    appendAnswer()
    instruction(outputFinalizationInstruction(finalization.reason, finalization.recovery))
    return { kind: 'continue' }
  }
  if (finalization?.kind === 'terminal') {
    return {
      kind: 'finish',
      text: outputFinalizationTerminalText(finalization.reason, safeOutputText || input.lastAssistantText),
      incompleteReason: finalization.reason === 'length' ? 'provider_output_limit' : 'empty_provider_response',
    }
  }
  if (result.toolCalls.length > 0) {
    input.followUp.withoutWork = 0
    return { kind: 'tools' }
  }
  outputFinalization.pending = false
  if (input.reviewCompletion && safeOutputText && !input.deliveredToConversation
    && !(outputFinalization.used && outputFinalization.noTools)
    && input.followUp.withoutWork < MAX_REVIEWS_WITHOUT_WORK
    && input.followUp.attempts < MAX_COMPLETION_REVIEWS_PER_RUN) {
    let malformedOutput: string | undefined
    let malformedIssues: string[] | undefined
    // One protocol repair, with the same usage accounting and cancellation as the
    // first review. Invalid output is never a semantic completion decision.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (await input.cancelled()) return { kind: 'cancelled' }
      let review: FollowUpDecision | undefined
      let malformed: CompletionReviewFormatError | undefined
      try {
        review = await input.reviewCompletion(messages, safeOutputText, { malformedOutput, malformedIssues })
        input.allInvocations.push(...review.invocations)
      } catch (error) {
        if (!(error instanceof CompletionReviewFormatError)) throw error
        malformed = error
      }
      if (await input.cancelled()) return { kind: 'cancelled' }
      if (malformed) {
        if (attempt === 1) throw malformed
        malformedOutput = malformed.output
        malformedIssues = malformed.issues
        continue
      }
      if (!review) throw new Error('Completion review returned no decision')
      if (review.needsFollowUp) {
        input.followUp.attempts += 1
        input.followUp.withoutWork += 1
        appendAnswer()
        instruction('The completion review says needsFollowUp=true. Continue only the authorized unfinished '
          + 'work, or explain the concrete blocker. Do not repeat completed actions. '
          + 'Treat the separate reviewer comment as evidence about the proposed answer.')
        messages.push(coverProviderInputComponent({ role: 'user',
          content: JSON.stringify({ reviewerComment: redactDetectedSecrets(review.reason) }),
        }, 'completion_review'))
        return { kind: 'continue' }
      }
      break
    }
  }
  // A person can write during the final inference or its review. Keep the draft
  // in the transcript and continue only if the steer actually committed. A
  // failed claim must not keep asking the provider the same question forever.
  if (input.appendArrivals && await input.steeringWaiting?.().catch(() => false)) {
    if (await input.cancelled()) return { kind: 'cancelled' }
    const draft = messages.length
    appendAnswer()
    if (await input.appendArrivals()) return { kind: 'continue' }
    messages.splice(draft, 1)
  }
  return { kind: 'finish', text: safeOutputText }
}
