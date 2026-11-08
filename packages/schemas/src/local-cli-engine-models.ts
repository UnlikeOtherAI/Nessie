import { z } from 'zod'
import {
  LocalCliEngineSchema, LocalInferenceAvailabilityReasonSchema, AgentAvailabilityProjectionSchema,
  type LocalCliEngine,
} from '@nessie/executor-protocol'

/**
 * Nessie's side of Claude Code and Codex on a computer
 * (executor/docs/local-cli-engines.md): a `local_cli` host advertises one
 * model, named `cli:<engine>` or `cli:<engine>:<profileId>`, that the
 * computer answers through the installed CLI with its own sign-in.
 */

/**
 * The context a CLI engine binding plans with. The CLI reports no window and
 * manages its own, so Nessie sends the agent's ordinary budget — the worker's
 * default context window — and never asks the owner to enter one.
 */
export const LOCAL_CLI_CONTEXT_TOKENS = 100_000

/**
 * The product name, the program a person runs to sign in, and the company
 * whose cloud answers: prompts leave the computer under the owner's own plan,
 * so a CLI engine is never presented as staying on the computer.
 */
type LocalCliEngineNames = { label: string; program: string; company: string }
export const LOCAL_CLI_ENGINES: Readonly<Record<LocalCliEngine, LocalCliEngineNames>> = {
  'claude-code': { label: 'Claude Code', program: 'claude', company: 'Anthropic' },
  codex: { label: 'Codex', program: 'codex', company: 'OpenAI' },
}

const MODEL_NAME = /^cli:(claude-code|codex)(?::([0-9a-f-]{36}))?$/

/** The engine a CLI model name names, or null for any other model. */
export const localCliEngineOfModelName = (name: string | null | undefined): LocalCliEngine | null => {
  const match = name ? MODEL_NAME.exec(name) : null
  return match ? LocalCliEngineSchema.parse(match[1]) : null
}

/** A CLI engine answers only while its CLI is signed in; every other model is ready when reported. */
export const localModelIsSignedIn = (model: { cliEngine?: LocalCliEngine; cliEngineState?: string }): boolean =>
  model.cliEngine === undefined || model.cliEngineState === 'ready'

/**
 * Availability reasons only Nessie produces, for a CLI engine: the computer's
 * owner turned it off there (`turned_off`, distinct from offline and paused),
 * or its CLI is signed out (`signed_out`).
 */
export const LocalCliAvailabilityReasonSchema = z.enum(['turned_off', 'signed_out'])

/** The agent availability Nessie answers: the computer protocol's projection plus the CLI reasons. */
export const AgentAvailabilityViewSchema = AgentAvailabilityProjectionSchema.extend({
  reason: LocalInferenceAvailabilityReasonSchema.or(LocalCliAvailabilityReasonSchema),
})
export type AgentAvailabilityView = z.infer<typeof AgentAvailabilityViewSchema>
