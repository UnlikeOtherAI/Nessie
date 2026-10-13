import { z } from 'zod'

import { AgentFailureNoticeKeySchema } from './agent-failure-notice.js'
import { ActiveRunStatusSchema } from './agent-conversations.js'
import { RunStatusSchema } from './lifecycle.js'

// The vocabulary of a run's ending (docs/plans/2026-10-12-run-liveness-and-ownership.md,
// I2, I3 and I8). `@nessie/db`'s `transitionRunTerminal` is the one writer of a
// terminal run status; what it owes after commit rides the keyed follow-up job
// below, whose handler lives in the worker.

/** The status a run ends in. Every other status is active (`ActiveRunStatusSchema`). */
export const RunTerminalOutcomeSchema = RunStatusSchema.extract(['completed', 'failed', 'cancelled'])
export type RunTerminalOutcome = z.infer<typeof RunTerminalOutcomeSchema>

/**
 * Why an ending posts nothing in its thread (I8): an ending that says nothing
 * says so explicitly, rather than by the absence of a notice.
 *
 * - `answered`: the run completed; its committed answer is the reply.
 * - `agent_deleted`: the agent was soft-deleted; a notice would be the deleted agent speaking.
 * - `pa_presence`: a Personal Assistant presence run whose owner left or was deactivated;
 *   a notice would itself be an unauthorized PA action.
 * - `private_owner_deactivated`: a private agent whose owner was deactivated.
 * - `deepwater_handoff`: a DeepWater handoff run, whose outcome DeepWater's own card reports.
 * - `admission_revoked`: a queued run whose last-moment admission no longer holds
 *   (a lapsed schedule, a customer wake with nothing to answer, a stopped event trigger).
 */
export const RunTerminalQuietReasonSchema = z.enum([
  'answered',
  'agent_deleted',
  'pa_presence',
  'private_owner_deactivated',
  'deepwater_handoff',
  'admission_revoked',
])
export type RunTerminalQuietReason = z.infer<typeof RunTerminalQuietReasonSchema>

/** A notice a person reads in the run's thread: a failure key, or the Stop notice. */
export const RunTerminalNoticeKeySchema = z.union([AgentFailureNoticeKeySchema, z.literal('cancelled')])
export type RunTerminalNoticeKey = z.infer<typeof RunTerminalNoticeKeySchema>

/**
 * What a run's ending tells people (I8):
 *
 * - `notice`: an interactive run owed a reply posts this notice in its thread.
 * - `delivery_record`: an unattended run records its delivery outcome and posts
 *   no repeating apology (`worker/src/run/execute/failure.ts`).
 * - `quiet`: nothing is posted, for the stated reason.
 *
 * `transitionRunTerminal` rewrites a failure `notice` to the Stop notice when an
 * explicit Stop turns the failure into `cancelled` (I3), so the follow-up always
 * carries the policy of the outcome that was committed.
 */
export const RunTerminalNoticePolicySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('notice'), key: RunTerminalNoticeKeySchema }).strict(),
  z.object({ kind: z.literal('delivery_record') }).strict(),
  z.object({ kind: z.literal('quiet'), reason: RunTerminalQuietReasonSchema }).strict(),
])
export type RunTerminalNoticePolicy = z.infer<typeof RunTerminalNoticePolicySchema>

/**
 * Everything a terminal run owes after its commit — the notice, crash-state
 * invocations, invocation settlement, `cleanupTerminalRun`'s obligations,
 * realtime, browser cleanup and the thread drain — is done by the handler of
 * this topic, keyed by run so a replay changes nothing. Its row is inserted in
 * the same transaction as the terminal status, so a run is never terminal
 * without it.
 */
export const RUN_TERMINAL_FOLLOWUP_TOPIC = 'run.terminal.followup'

/** The follow-up's idempotency key: one per run, because a run ends once. */
export const runTerminalFollowupKey = (runId: string): string => `${RUN_TERMINAL_FOLLOWUP_TOPIC}:${runId}`

export const RunTerminalFollowupJobPayloadSchema = z.object({
  runId: z.string().uuid(),
  /** The committed outcome, after precedence: never the one merely requested. */
  outcome: RunTerminalOutcomeSchema,
  /** The active status the transition ended the run from. */
  priorStatus: ActiveRunStatusSchema,
  notice: RunTerminalNoticePolicySchema,
}).strict()
export type RunTerminalFollowupJobPayload = z.infer<typeof RunTerminalFollowupJobPayloadSchema>
