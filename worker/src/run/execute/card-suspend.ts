import { reconcileParkedCardBestEffort } from '../../parked-card.js'
import { type RunExecuteJobPayload } from '@nessie/schemas'
import type { InvocationRecord } from '@nessie/runtime'
import { Prisma } from '@prisma/client'

import {
  applySuspendedState,
  persistSuspensionCheckpoint,
  postSuspensionNotice,
  writeSuspensionNotice,
} from './run-suspend.js'
import { generateCheckpointNote } from './run-stop.js'
import type { RunInference } from './run-inference.js'
import type { ExecutionDependencies, RunContext } from './types.js'

export type CardSuspendPlan = {
  cardId: string
  checkpointId: string
  appConnection?: boolean
}

/**
 * Suspending a run on an interactive card posted with `wait: true`.
 *
 * Unlike an approval gate there is no notice to write: the card **is** the
 * notice, and it is already in the thread. Anything the model said in the same
 * turn is still its own words and is posted; silence posts nothing, so a bare
 * "here is a card" run adds exactly one message to the conversation.
 */
export const prepareCardSuspend = async (
  deps: ExecutionDependencies,
  context: RunContext,
  input: {
    cardId: string
    appConnection?: boolean
    goal: string
    inference: RunInference
    invocationSink: InvocationRecord[]
    lastAssistantText: string
    messages: Parameters<typeof generateCheckpointNote>[2]['messages']
    priorGeneration: number
  },
): Promise<CardSuspendPlan> => {
  const checkpointId = await persistSuspensionCheckpoint(deps, context, {
    eventPayload: { cardId: input.cardId },
    goal: input.goal,
    inference: input.inference,
    invocationSink: input.invocationSink,
    lastAssistantText: input.lastAssistantText,
    messages: input.messages,
    priorGeneration: input.priorGeneration,
    reason: 'card_response',
  })
  return { cardId: input.cardId, checkpointId, appConnection: input.appConnection }
}

export const suspendRunForCard = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: CardSuspendPlan & {
    invocations: InvocationRecord[]
    responseText: string
  },
): Promise<void> => {
  const responseText = input.responseText.trim()
  let announceNotice: (() => Promise<void>) | undefined
  if (responseText && !input.appConnection) await context.assertInvestigationCurrent?.()
  if (responseText && input.appConnection) {
    await postSuspensionNotice(deps, context, { content: responseText })
  }

  await applySuspendedState(deps, payload, context, {
    // The answer may already be on the card. Complete its wait binding and
    // park the run under one card-row lock, whichever operation won first.
    bindCard: input.appConnection ? undefined : async tx => {
      const result = await tx.agentCard.updateMany({
        where: {
          id: input.cardId, runId: context.run.id, resumeState: { equals: Prisma.DbNull },
          run: { status: 'running' },
          OR: [{ waitRunId: null }, { waitRunId: context.run.id }],
        },
        data: {
          waitRunId: context.run.id,
          resumeState: {
            actorContext: payload.actorContext,
            interactive: payload.interactive ?? false,
            messageId: payload.messageId,
          } as Prisma.InputJsonValue,
        },
      })
      if (result.count === 1) {
        if (responseText) announceNotice = await writeSuspensionNotice(tx, deps, context, { content: responseText })
        return true
      }
      // A replay after parking or cancellation needs no more writes. A live
      // run with a different or missing card must fail visibly.
      const settled = await tx.agentCard.findFirst({
        where: { id: input.cardId, runId: context.run.id, run: { status: { not: 'running' } } }, select: { id: true },
      })
      if (!settled) throw new Error('The running job could not bind its waiting card.')
      return false
    },
    agentStatus: 'waiting_input',
    invocations: input.invocations,
    runStatus: 'waiting_input',
  })
  await announceNotice?.()
  if (!input.appConnection) {
    // The press can commit while the checkpoint note is being generated.
    // Retry through API maintenance if the process stops or admission is temporarily unavailable.
    await reconcileParkedCardBestEffort(deps.prisma, input.cardId, deps.humanAuthorityAdmission)
  }
}
