import type { LocalCliEngine } from '@nessie/executor-protocol/local-cli-engine'

/**
 * How Nessie names a Claude Code or Codex engine, its provider, and the
 * command its owner runs on the computer to sign it in
 * (executor docs/local-cli-engines.md §1). Product names, never translated.
 */
export const LOCAL_CLI_ENGINES: Readonly<Record<LocalCliEngine, {
  label: string; vendor: string; signInCommand: string
}>> = {
  'claude-code': { label: 'Claude Code', vendor: 'Anthropic', signInCommand: 'claude' },
  codex: { label: 'Codex', vendor: 'OpenAI', signInCommand: 'codex' },
}
