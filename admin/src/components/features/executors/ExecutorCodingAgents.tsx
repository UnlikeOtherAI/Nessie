import { EXECUTOR_CODING_MERGE_COMMANDS, type ExecutorCodingSessionsFacts } from '@nessie/schemas'

import { EXECUTOR_CODING_AGENT_LABELS } from './executor-presentation'

/**
 * What the machine's built-in coding bridge may do, read from the power facts
 * the signed descriptor carries: which coding agents, in which standing
 * permission mode, with how many pre-allowed commands, in which named folders,
 * how many sessions each may keep open, whether a ticket agent may answer its
 * own session's questions, which models a session may pick, given which
 * environment variables, under which configuration.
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

// Claude Code's `--permission-mode`; `default` means the CLI's own settings on
// that machine decide, which is what a reviewer has to read it as.
const CLAUDE_MODE_LABEL: Record<string, string> = {
  acceptEdits: 'accept edits',
  auto: 'auto mode',
  bypassPermissions: 'bypasses permissions',
  default: 'its own settings on the computer',
  dontAsk: 'denies what is not pre-allowed',
  manual: 'manual approval',
  plan: 'plan mode',
}

// The approval and sandbox stance Codex's reviewed arguments choose.
const CODEX_MODE_LABEL: Record<string, string> = {
  approveForMe: 'approves its own requests',
  bypassApprovalsAndSandbox: 'no approvals and no sandbox',
  default: 'its own settings on the computer',
  fullAuto: 'full auto',
}

const modeLabel = (agent: 'claude' | 'codex', mode: string): string => {
  if (agent === 'codex' && mode.startsWith('sandbox:')) return `sandbox ${mode.slice('sandbox:'.length)}`
  return (agent === 'claude' ? CLAUDE_MODE_LABEL : CODEX_MODE_LABEL)[mode] ?? mode
}

// An older executor's terminal ran one program configured on the computer.
const terminalTerms = (facts: ExecutorCodingSessionsFacts): string => facts.terminalCommands === 'commandRules'
  ? 'any program this computer’s command rules permit, in any folder, with full host user authority'
  : 'one program configured on the computer, with full host user authority'

const listed = (names: readonly string[]): string => names.length <= 1
  ? names.join('')
  : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

const commandCount = (count: number): string => count === 0
  ? 'no pre-allowed commands'
  : `${count} pre-allowed command${count === 1 ? '' : 's'}`

export const describeExecutorCodingAgents = (facts: ExecutorCodingSessionsFacts): string => {
  const agents = facts.agents.flatMap((agent) => {
    if (agent === 'terminal') return []
    const terms = [modeLabel(agent, facts.permissionMode[agent] ?? 'default')]
    // `allowedToolCount` counts Claude Code's `allowedTools`; Codex has none.
    if (agent === 'claude') terms.push(commandCount(facts.allowedToolCount))
    return [`${EXECUTOR_CODING_AGENT_LABELS[agent]} (${terms.join(', ')})`]
  })
  // A terminal is not confined to the roots, so it is stated on its own.
  return [
    ...(agents.length ? [`${listed(agents)} in ${listed(facts.rootNames)}`] : []),
    ...(facts.agents.includes('terminal') ? [`${EXECUTOR_CODING_AGENT_LABELS.terminal} (${terminalTerms(facts)})`] : []),
  ].join('; ')
}

/** Show the numerical quota when the computer enforces one. */
export const describeExecutorCodingSessionQuota = (facts: ExecutorCodingSessionsFacts): string | undefined => {
  const most = facts.maxLiveSessionsPerOwner
  if (most == null) return undefined
  return `Each agent may keep ${most === 1 ? 'one session' : `up to ${most} sessions`} open at once for the `
    + 'person it works for.'
}

/**
 * Whether a ticket on this machine can reach a merge on its own, from the
 * signed `mergeCommands` fact, or nothing for a machine too old to state it.
 */
export const describeExecutorCodingMerge = (facts: ExecutorCodingSessionsFacts): string | undefined => {
  const allowed = facts.mergeCommands
  if (allowed === undefined || !facts.agents.includes('claude')) return undefined
  const missing = EXECUTOR_CODING_MERGE_COMMANDS.filter((command) => !allowed.includes(command))
  return missing.length === 0
    ? 'Claude Code may push, open, watch and merge pull requests without asking.'
    : `Claude Code must ask before ${listed(missing)}, so work here stops at an open pull request.`
}

/** The offered agents that take a task and raise prompts: Claude Code and Codex, never a terminal. */
const promptingAgents = (facts: ExecutorCodingSessionsFacts): ('claude' | 'codex')[] => (
  facts.agents.filter((agent): agent is 'claude' | 'codex' => agent !== 'terminal')
)

/**
 * Whether a ticket agent may answer its own session's ordinary questions, from
 * the signed `ticketQuestions` and `ownerAnswers` facts. Approvals, secrets and
 * sign-ins never pass to the agent. Without `ownerAnswers` (an older revision,
 * or settings not applied since) the computer turns every prompt down itself.
 */
export const describeExecutorTicketQuestions = (facts: ExecutorCodingSessionsFacts): string => {
  if (promptingAgents(facts).length === 0) {
    return 'Only terminal sessions run here, so ticket agents have no Claude Code or Codex questions to answer.'
  }
  if (facts.ticketQuestions) {
    return 'Ticket agents may answer ordinary engineering questions in their own Claude Code or Codex session. '
      + 'Approvals, secrets and sign-ins still wait for the owner.'
  }
  if (facts.ownerAnswers) {
    return 'Ticket agents may not answer questions in their Claude Code or Codex sessions. Every question, '
      + 'approval and secret waits for the owner. Turning on ticketQuestions in the computer’s coding-session '
      + 'settings creates a new revision to approve.'
  }
  return 'This revision doesn’t send Claude Code or Codex prompts to Nessie. The computer turns down each '
    + 'question, approval and secret request, so ticket agents can’t answer them either.'
}

/**
 * Which models a session may be started with, as the signed `models` fact names
 * them. An empty list names none; the computer may still offer a live list at
 * start, so it is not read as "default only". Absent is an older revision whose
 * bridge takes no model at all.
 */
export const describeExecutorCodingModels = (facts: ExecutorCodingSessionsFacts): string | undefined => {
  const agents = promptingAgents(facts)
  if (agents.length === 0) return undefined
  const models = facts.models
  if (models === undefined) {
    return 'This revision names no models, so sessions always start with the computer’s default model.'
  }
  const named = agents.map((agent) => {
    const names = models[agent] ?? []
    return `${EXECUTOR_CODING_AGENT_LABELS[agent]}: ${names.length ? listed(names) : 'none'}`
  })
  return `Models this revision names for agents to pick — ${named.join('; ')}.`
}

export const ExecutorCodingAgents = ({ codingSessions }: ExecutorCodingAgentsProps) => {
  if (!codingSessions) return null
  const quota = describeExecutorCodingSessionQuota(codingSessions)
  const merge = describeExecutorCodingMerge(codingSessions)
  const models = describeExecutorCodingModels(codingSessions)
  return (
    <div className="mt-1 grid gap-0.5 text-[color:var(--tx2)]">
      <p>
        <span className="font-medium text-[color:var(--tx)]">Coding agents on this computer:</span>{' '}
        {describeExecutorCodingAgents(codingSessions)}
      </p>
      {quota ? <p>{quota}</p> : null}
      {merge ? <p>{merge}</p> : null}
      <p>{describeExecutorTicketQuestions(codingSessions)}</p>
      {models ? <p>{models}</p> : null}
      {codingSessions.environmentNames.length > 0 ? (
        <p>Given the variables {listed(codingSessions.environmentNames)}.</p>
      ) : null}
      <p className="text-[color:var(--tx3)]">
        They work as this computer’s user, with its files and logins. Configuration{' '}
        <span className="font-mono" title={codingSessions.configDigest}>
          {codingSessions.configDigest.slice(0, 'sha256:'.length + 12)}…
        </span>
      </p>
    </div>
  )
}
