import type { TFunction } from 'i18next'
import { LOCAL_CLI_ENGINES } from '@nessie/schemas'
import type { LocalInferenceHost } from '../../../facades/local-inference/hooks'

/** What a Claude Code or Codex host is called and whose plan it spends, for its copy. */
export const localCliWordValues = (engine: keyof typeof LOCAL_CLI_ENGINES, computer: string) => ({
  engine: LOCAL_CLI_ENGINES[engine].label, vendor: LOCAL_CLI_ENGINES[engine].vendor,
  command: LOCAL_CLI_ENGINES[engine].signInCommand, computer,
})

/**
 * Why a Claude Code or Codex engine cannot answer, in the contract's words
 * (executor docs/local-cli-engines.md §1): turned off, signed out with the
 * command that signs it in, or not on that computer. Null when none applies;
 * offline and paused keep their own words.
 */
export const localCliWithdrawnWords = (host: LocalInferenceHost, computer: string,
  t: TFunction<'settingsConnections'>): string | null => {
  if (!host.cli) return null
  const values = localCliWordValues(host.cli.engine, computer)
  const signedOut = host.cli.withdrawnReason === 'signed_out'
    || host.models.some((model) => model.cliEngineState === 'signed_out')
  if (host.cli.withdrawnReason === 'switched_off') return t('localInference.cli.switchedOff', values)
  if (signedOut) return t('localInference.cli.signedOut', values)
  if (host.cli.withdrawnReason === 'not_installed') return t('localInference.cli.notInstalled', values)
  return null
}
