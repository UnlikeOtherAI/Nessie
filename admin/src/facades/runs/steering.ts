// A thought steer: what a person typed into a working run's thought process,
// addressed to that run alone and kept with its outcome
// (docs/standards/tech-and-run-budgets.md → "A message reaches a working run").
// React-free so the dialog's reading of it is unit-testable.

import type { RunThinkingLog } from '../threads/thinking'

export type RunSteeringDropReason = 'finished' | 'stopped' | 'paused' | 'suspended'

// `POST /api/runs/:runId/steer`'s answer, and each of the viewer's own inputs on
// the thinking bootstrap and the full log. `waiting` until the run reads it;
// `taken` once it has — `chunkId` names the `message` chunk standing where it was
// read; `dropped`, with the reason, when the run ended first.
export type RunSteeringInputView = {
  chunkId: string | null
  content: string
  createdAt: string
  dropReason: RunSteeringDropReason | null
  id: string
  runId: string
  state: 'waiting' | 'taken' | 'dropped'
  // Absent from a server predating the durable chat receipt.
  sentToChatAt?: string | null
  sentMessageId?: string | null
}

/** The log with this input in it: a repeat of an id replaces its row where it stands. */
export const withSteeringInput = (log: RunThinkingLog, input: RunSteeringInputView): RunThinkingLog => {
  const inputs = log.steeringInputs ?? []
  return {
    ...log,
    steeringInputs: inputs.some((existing) => existing.id === input.id)
      ? inputs.map((existing) => (existing.id === input.id ? input : existing))
      : [...inputs, input],
  }
}
