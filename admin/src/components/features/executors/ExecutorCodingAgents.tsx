import { EXECUTOR_CODING_MERGE_COMMANDS, type ExecutorCodingSessionsFacts } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import i18n from '../../../i18n/i18n'
import { EXECUTOR_CODING_AGENT_LABELS } from './executor-presentation'

/**
 * What the machine's built-in coding bridge may do, read from the power facts
 * the signed descriptor carries: which coding agents, in which standing
 * permission mode, with how many pre-allowed commands, in which named folders,
 * how many sessions each may keep open, given
 * which environment variables, under which configuration.
 *
 * It sits beside {@link ExecutorMcpServers} because a coding agent acts as the
 * machine's own user — their files, their git and SSH credentials, their
 * coding-agent login — and offering or widening that is a revision somebody
 * approves. Absent facts render nothing: the descriptor carries them exactly
 * when the machine offers the bridge. Paths, programs and values never leave
 * the host, so there is deliberately nothing more to show.
 */
export type ExecutorCodingAgentsProps = {
  codingSessions?: ExecutorCodingSessionsFacts
}

const word = (key: string, values: Record<string, unknown> = {}): string =>
  i18n.t(`codingAgents.${key}`, { ns: 'executors', ...values })

// Claude Code's `--permission-mode`, or the approval and sandbox stance Codex's reviewed arguments
// choose; `default` means the CLI's own settings on that machine decide, which is what a reviewer has
// to read it as. A mode this build does not know is shown as the computer named it.
const modeLabel = (agent: 'claude' | 'codex', mode: string): string => {
  if (agent === 'codex' && mode.startsWith('sandbox:')) {
    return word('sandbox', { sandbox: mode.slice('sandbox:'.length) })
  }
  return word(`${agent === 'claude' ? 'claudeModes' : 'codexModes'}.${mode}`, { defaultValue: mode })
}

// An older executor's terminal ran one program configured on the computer.
const terminalTerms = (facts: ExecutorCodingSessionsFacts): string =>
  word(facts.terminalCommands === 'commandRules' ? 'terminalRules' : 'terminalOne')

const listed = (names: readonly string[]): string =>
  new Intl.ListFormat(i18n.resolvedLanguage || 'en-GB', { style: 'long', type: 'conjunction' }).format(names)

const commandCount = (count: number): string =>
  count === 0 ? word('noPreAllowed') : word('preAllowed', { count })

export const describeExecutorCodingAgents = (facts: ExecutorCodingSessionsFacts): string => {
  const agents = facts.agents.flatMap((agent) => {
    if (agent === 'terminal') return []
    const terms = [modeLabel(agent, facts.permissionMode[agent] ?? 'default')]
    // `allowedToolCount` counts Claude Code's `allowedTools`; Codex has none.
    if (agent === 'claude') terms.push(commandCount(facts.allowedToolCount))
    return [word('agent', { agent: EXECUTOR_CODING_AGENT_LABELS[agent], terms: terms.join(', ') })]
  })
  // A terminal is not confined to the roots, so it is stated on its own.
  return [
    ...(agents.length ? [word('inFolders', { agents: listed(agents), folders: listed(facts.rootNames) })] : []),
    ...(facts.agents.includes('terminal')
      ? [word('agent', { agent: EXECUTOR_CODING_AGENT_LABELS.terminal, terms: terminalTerms(facts) })]
      : []),
  ].join('; ')
}

/** Show the numerical quota when the computer enforces one. */
export const describeExecutorCodingSessionQuota = (facts: ExecutorCodingSessionsFacts): string | undefined => {
  const most = facts.maxLiveSessionsPerOwner
  return most == null ? undefined : word('quota', { count: most })
}

/**
 * Whether a ticket on this machine can reach a merge on its own, from the
 * signed `mergeCommands` fact, or nothing for a machine too old to state it.
 */
export const describeExecutorCodingMerge = (facts: ExecutorCodingSessionsFacts): string | undefined => {
  const allowed = facts.mergeCommands
  if (allowed === undefined || !facts.agents.includes('claude')) return undefined
  const missing = EXECUTOR_CODING_MERGE_COMMANDS.filter((command) => !allowed.includes(command))
  return missing.length === 0 ? word('mergeAllowed') : word('mergeAsks', { commands: listed(missing) })
}

export const ExecutorCodingAgents = ({ codingSessions }: ExecutorCodingAgentsProps) => {
  // Subscribes the sentences above to the reader's language.
  useTranslation('executors')
  if (!codingSessions) return null
  const quota = describeExecutorCodingSessionQuota(codingSessions)
  const merge = describeExecutorCodingMerge(codingSessions)
  return (
    <div className="mt-1 grid gap-0.5 text-[color:var(--tx2)]">
      <p>
        <span className="font-medium text-[color:var(--tx)]">{word('label')}</span>{' '}
        {describeExecutorCodingAgents(codingSessions)}
      </p>
      {quota ? <p>{quota}</p> : null}
      {merge ? <p>{merge}</p> : null}
      {codingSessions.environmentNames.length > 0 ? (
        <p>{word('environment', { names: listed(codingSessions.environmentNames) })}</p>
      ) : null}
      <p className="text-[color:var(--tx3)]">
        {word('account')}{' '}
        <span className="font-mono" title={codingSessions.configDigest}>
          {codingSessions.configDigest.slice(0, 'sha256:'.length + 12)}…
        </span>
      </p>
    </div>
  )
}
