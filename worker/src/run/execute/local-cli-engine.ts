import {
  LOCAL_CLI_ENGINES, LocalCliEngineSchema, LocalCliWithdrawReasonSchema, type AgentFailureNoticeKey,
  type LocalCliEngine, type LocalInferenceReasoningEffort,
} from '@nessie/schemas'

import { LocalInferenceDispatchError } from './local-inference-dispatch-error.js'

/** A Claude Code or Codex engine a run's local binding answers through (executor docs/local-cli-engines.md). */
export type RunLocalCliEngine = { engine: LocalCliEngine; computerLabel: string }

/** The facts of a `local_cli` host the run reads; null for any other host. */
export const runLocalCliEngine = (host: { role: string; cliEngine: string | null },
  computerLabel: string | null | undefined): RunLocalCliEngine | null => {
  if (host.role !== 'local_cli') return null
  const engine = LocalCliEngineSchema.safeParse(host.cliEngine)
  return engine.success ? { engine: engine.data, computerLabel: computerLabel || LOCAL_CLI_ENGINES[engine.data].label }
    : null
}

/**
 * Why the engine cannot take this run, in the contract's words: turned off,
 * signed out (with the command that signs it in) or not on that computer.
 * `ownerStep` is said only to the computer's owner, who is the one who can act.
 */
export const localCliEngineRefusal = (cli: RunLocalCliEngine, state: {
  withdrawnReason: string | null; signedOut: boolean
}): { reason: string; ownerStep: string; modelFailureReason: AgentFailureNoticeKey } | null => {
  const { label, signInCommand } = LOCAL_CLI_ENGINES[cli.engine]
  const computer = cli.computerLabel
  const withdrawn = LocalCliWithdrawReasonSchema.safeParse(state.withdrawnReason)
  const reason = withdrawn.success ? withdrawn.data : state.signedOut ? 'signed_out' : null
  if (reason === 'switched_off') {
    return { reason: `${label} is turned off on ${computer}`, ownerStep: `Turn on Make available for ${label} in `
      + 'Nessie Computer there', modelFailureReason: 'local_configuration' }
  }
  if (reason === 'signed_out') {
    return { reason: `${label} on ${computer} is signed out`,
      ownerStep: `Run \`${signInCommand}\` on that computer to sign in`, modelFailureReason: 'local_cli_signed_out' }
  }
  if (reason === 'not_installed') {
    return { reason: `${label} is not on ${computer}`, ownerStep: `Install ${label} there and sign in`,
      modelFailureReason: 'local_cli_not_installed' }
  }
  return null
}

/** The CLI engines take only these efforts (`--effort`, `model_reasoning_effort`). */
export const localCliReasoningEffort = (
  effort: LocalInferenceReasoningEffort | undefined,
): 'low' | 'medium' | 'high' | undefined =>
  effort === 'low' || effort === 'medium' || effort === 'high' ? effort : undefined

/** An engine's refusal code (its error frame) as the notice its reader sees. */
const CLI_REFUSALS: Readonly<Record<string, AgentFailureNoticeKey>> = {
  cli_signed_out: 'local_cli_signed_out',
  cli_not_installed: 'local_cli_not_installed',
  cli_unsupported: 'local_cli_unsupported',
  session_stopped: 'local_cli_stopped',
  cancelled: 'local_cli_stopped',
  inference_incomplete: 'local_cli_incomplete',
  model_changed: 'local_cli_changed',
}

/** A host's error-frame code, worded for a CLI engine when it names one. */
export const localCliFrameError = (code: string, cli: RunLocalCliEngine | undefined): LocalInferenceDispatchError => {
  const notice = cli ? CLI_REFUSALS[code] : undefined
  if (!cli || !notice) return new LocalInferenceDispatchError(code)
  const { label, signInCommand } = LOCAL_CLI_ENGINES[cli.engine]
  return new LocalInferenceDispatchError(code, { notice, retryable: false,
    noticeDetail: { subject: label, computer: cli.computerLabel,
      ...(notice === 'local_cli_signed_out' ? { command: signInCommand } : {}) } })
}
