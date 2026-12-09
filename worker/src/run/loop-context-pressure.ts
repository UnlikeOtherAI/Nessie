// The loop's side of saving and condensing (docs/standards/context-capacity.md).
//
// Each iteration top measures the whole request (`context-pressure.ts`). At
// the save line a run that keeps a work log is given one save turn — a notice
// naming the save tools it has — and is condensed straight after it; a run
// without one is condensed at once. An overflow condenses the same way and
// retries the call. A condensation with no new saved work twice running earns
// a notice and the existing review; three times, the run pauses where it is.

import type { InvocationRecord, ProviderMessage } from '@nessie/runtime'
import type { AgenticLoopInput } from './agentic-loop-types.js'
import { createCompactionGovernor, type ContextPlan } from './context-window.js'
import {
  estimateRequestTokens, measureRequestTokens, mustCondenseFirst, reportedInputTokens, saveNoticeTokens,
  type RequestMeasurement,
} from './context-pressure.js'
import { createLoopContextMaintenance } from './loop-working-context.js'
import { restoreCompactionGovernor, type LoopResumeState } from './loop-resume.js'
import { IDLE_SAVE_TURN, loadedSaveTools, saveTurnNotice, type SaveTurnState } from './save-turn.js'
import { coverProviderInputComponent } from './execute/provenanced-provider-input.js'

/** Condensations in a row with nothing new saved before the notice and review, and before the pause. */
export const STALL_NOTICE_CONDENSATIONS = 2
export const STALL_PAUSE_CONDENSATIONS = 3

const STALL_NOTICE = `${STALL_NOTICE_CONDENSATIONS} condensations of your working context have passed with nothing `
  + 'new saved: no Outbox item, no finished plan step and no page you had not read before. Your work log lists '
  + 'what you already have; answer from it instead of reading the same pages again. Save finished work now, or '
  + 'change approach. If something blocks you, say what it is.'

export const createLoopContextPressure = (input: AgenticLoopInput, options: {
  messages: ProviderMessage[]
  getPlan: () => ContextPlan
  checkpoint: () => Promise<void>
  resume: LoopResumeState | null
  recordAttempt: (iteration: number) => void
}) => {
  const { messages, getPlan, resume } = options
  const governor = createCompactionGovernor()
  if (resume) restoreCompactionGovernor(governor, resume)
  const maintain = createLoopContextMaintenance(input, { ...options, governor })
  const keepsWork = Boolean(input.contextController?.workLog)
  let saveTurn: SaveTurnState = resume?.saveTurn ?? IDLE_SAVE_TURN
  let measurement: RequestMeasurement | null = resume?.requestMeasurement ?? null
  // An overflow's condensation happens inside the call's retry; a stall it
  // reveals pauses the run at the next iteration top.
  let stallPending = false

  const push = (content: string): void => {
    messages.push(coverProviderInputComponent({ content, role: 'user' }, 'loop_instruction'))
  }

  const stalledLongEnough = async (): Promise<boolean> => {
    if ((input.contextController?.workLog?.emptyCondensations() ?? 0) < STALL_PAUSE_CONDENSATIONS) return false
    await input.contextController!.workLog!.markStalled()
    return true
  }

  /** Condense now; true when the run has stalled long enough to pause. */
  const condense = async (iteration: number, targetTokens?: number): Promise<boolean> => {
    await maintain(iteration, targetTokens)
    measurement = null
    if (await stalledLongEnough()) return true
    const stalled = input.contextController?.workLog?.emptyCondensations() ?? 0
    if (stalled === STALL_NOTICE_CONDENSATIONS) {
      const evidence = input.contextController!.workLog!.reviewEvidence()
      const verdict = input.reviewDiscovery ? await input.reviewDiscovery(messages, evidence) : null
      push(STALL_NOTICE + (verdict && verdict.decision !== 'continue'
        ? ` A review of the recent work says: ${verdict.reason}${verdict.nextStep ? ` Next: ${verdict.nextStep}` : ''}`
        : ''))
    }
    return false
  }

  /**
   * At the iteration top, after admission and before the main call. True asks
   * the loop to pause: the run stalled across condensations.
   */
  const beforeInference = async (iteration: number, schemaTokens: number,
    toolNames: readonly string[]): Promise<boolean> => {
    if (stallPending) return true
    if (saveTurn.phase === 'condense') {
      saveTurn = IDLE_SAVE_TURN
      return condense(iteration)
    }
    if (saveTurn.phase === 'saving' || !governor.cooledDown(iteration)) return false
    const plan = getPlan()
    const measured = measureRequestTokens({ last: measurement, messages, schemaTokens,
      reservedInstructionTokens: plan.reservedInstructionTokens })
    if (measured < saveNoticeTokens(plan)) return false
    if (!keepsWork) return condense(iteration)
    const first = mustCondenseFirst(plan, measured)
    if (first && await condense(iteration)) return true
    push(saveTurnNotice(loadedSaveTools(toolNames, keepsWork), first))
    saveTurn = { phase: 'saving', condenseAfter: !first }
    return false
  }

  return {
    beforeInference,
    condense,
    /** Measure from the provider's own count of the call just made. */
    recordCall: (invocations: readonly InvocationRecord[], schemaTokens: number): void => {
      const reported = reportedInputTokens(invocations)
      measurement = reported === null ? null : { reportedTokens: reported,
        estimatedTokens: estimateRequestTokens(messages, schemaTokens, getPlan().reservedInstructionTokens) }
    },
    /** The provider or the capacity check refused the request as too large: condense, then retry. */
    recoverOverflow: async (iteration: number): Promise<void> => {
      await maintain(iteration)
      measurement = null
      stallPending ||= await stalledLongEnough()
    },
    /** When this batch closes the save turn, the moment its long results are shown short. */
    previewAt: (): Date | undefined => saveTurn.phase === 'saving' ? new Date() : undefined,
    afterBatch: (): void => {
      if (saveTurn.phase === 'saving') {
        saveTurn = saveTurn.condenseAfter ? { phase: 'condense', condenseAfter: false } : IDLE_SAVE_TURN
      }
    },
    snapshot: (): Pick<LoopResumeState, 'saveTurn' | 'requestMeasurement'> =>
      ({ saveTurn, requestMeasurement: measurement }),
  }
}
