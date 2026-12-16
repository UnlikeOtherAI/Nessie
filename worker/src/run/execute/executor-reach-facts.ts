// Machine-reach facts (docs/executor-protocol/conversation-leases.md → "What
// the agent is told").
//
// One line, or none, telling the model what it can reach on a person's
// machine this turn: the local-apps pair is bound, a conversation lease exists
// but did not carry and why, or the agent is granted local apps and nothing
// binds them. Every input is structural — the run's own bindings, the lease
// outcome run setup recorded, the agent's grant rows, the room's membership —
// never message content. The facts change from run to run (the lease's window
// moves on every carry), so the prompt places them outside the byte-stable
// cache anchor.

import type { PrismaClient } from '@prisma/client'
import {
  EXECUTOR_LOCAL_APPS_OPERATION_KEYS,
  executorCodingSessionOwnerKey,
  STANDING_POLICY_REFUSAL_SENTENCES,
  type StandingPolicyRefusalReason,
} from '@nessie/executor-manage'
import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME, REPOSITORY_SETUP_SERVER,
  ExecutorCapabilityDescriptorSchema,
  ExecutorLocalMcpReportSchema,
  freshExecutorCodingModelCatalog,
} from '@nessie/schemas'

import {
  CODING_AGENT_LABELS, STRUCTURED_CODING_SESSION_TOOL_NAMES, TERMINAL_SESSION_TOOL_NAMES,
} from '../coding-session-tools.js'
import type { ExecutorHostOutputDisclosure } from '../executor-host-output.js'
import { ticketModelCatalogText } from '../ticket-coding-model-guidance.js'
import { executorToolName } from '../executor-toolset.js'
import type { TicketWorkMachine } from './ticket-work-setup.js'
import type { ExecutorLeaseCarryOutcome, ExecutorLeaseRefusalReason } from './types.js'

/** The first-class coding-session tools, when the toolset holds them. */
export type ExecutorCodingSessionsReach = {
  /** The coding agents the reviewed facts offer, as a person knows them. */
  agents: string[]
  roots: string[]
  modelOptions?: string
  terminal?: true
  /**
   * The open sessions this agent holds there for this person, as the machine
   * last reported them; null when its report did not list sessions at all.
   * A title is the first line of a task, which may have been written in
   * another conversation, so it is carried only in the person's own DM.
   */
  sessions: Array<{ sessionId: string; status: string; title?: string }> | null
}

export type ExecutorReachFacts =
  | { kind: 'machines'; machines: Array<{ executorId: string; facts: ExecutorReachFacts }> }
  /**
   * The local-apps pair is in this run's toolset, or the coding-session
   * tools on top of it are. `servers` is what the bound revision's reviewed
   * policy lets the pair reach (null when that descriptor no longer parses) —
   * every named program but the coding bridge, which the pair never reaches.
   * `pair: false` says the pair itself is not held, which happens
   * when the bridge is the only program named. `executorLabel` is set only in
   * a DM nobody but the person reads; `leaseExpiresAt` only while a live
   * lease covers the run.
   */
  | {
    codingSessions?: ExecutorCodingSessionsReach
    executorLabel: string | null
    kind: 'bound'
    leaseExpiresAt: Date | null
    repositorySetup?: boolean
    pair?: false
    servers: string[] | null
    /** Bound through a standing policy: coding sessions only, never another program. */
    standing?: true
  }
  /**
   * A person started this run on their machine with a bundle other than local
   * apps — files, a command, the browser — and these are its tools, already
   * loaded. Said so the model reaches for them first: told nothing, a small
   * model read "folder" and spent eleven turns in the knowledge base and the
   * sandbox file tools before it found the machine.
   */
  | { executorLabel: string | null; kind: 'operations'; toolNames: string[] }
  /** A lease covers this conversation and did not reach this run. */
  | { kind: 'refused'; reason: ExecutorLeaseRefusalReason }
  /**
   * A `ticket.work` run whose pinned machine the standing binder refused this
   * turn. A standing bind itself reads as `bound`, with no label: its thread
   * is a public room, and the DM-only naming rule never names a machine there.
   */
  | { kind: 'standing_refused'; reason: StandingPolicyRefusalReason }
  /** The agent is granted local apps, and nothing in this conversation binds them. */
  | { kind: 'unbound' }
  /**
   * A `ticket.work` run with no computer it can code on: none bound, or one
   * bound that offers it no coding sessions. Told nothing, an agent searched
   * its tool catalog turn after turn for a coding tool that was never there.
   */
  | { kind: 'ticket_no_computer'; bound: boolean }

const LOCAL_APPS_TOOL_NAMES = EXECUTOR_LOCAL_APPS_OPERATION_KEYS.map(executorToolName)
const NO_MACHINE_TOOLS = 'You have no machine tools this turn.'
const EXECUTOR_LABEL_MAXIMUM = 80

// One line per refusal. None names the machine: a lease can sit in a shared
// room whose other members may not know the executor exists.
const REFUSAL_LINES: Record<ExecutorLeaseRefusalReason, string> = {
  actor_not_holder: 'Machine tools only come with messages from the person who started the session.',
  not_interactive:
    'Machine tools only come with a live message from the person who started the session, and this turn is not one.',
  trigger_not_person:
    'Machine tools only come with messages the person who started the session sends from the composer themselves, '
    + 'and this turn\'s message did not come from there.',
  batch_not_person:
    'This turn answers several messages, and machine tools only come when every one of them is from the person '
    + 'who started the session.',
  lease_ended:
    'The session ended; if the person still wants it, they can start local apps again from the composer.',
  executor_unavailable:
    'The machine is offline or its policy changed; ask the person to start local apps again from the composer.',
}

const formatUtcMinute = (at: Date): string => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`

const SESSIONS_LISTED = 5
const SESSION_TITLE_MAXIMUM = 80

const oneLine = (value: string, max: number): string => {
  const flat = value.replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`
}

const codingSentences = (coding: ExecutorCodingSessionsReach, machine: string): string => {
  const agents = coding.agents.filter((label) => label !== CODING_AGENT_LABELS.terminal)
  const reach = [
    ...(agents.length ? [`You can have a coding agent on ${machine} (${agents.join(', ')}, in the folders `
      + `${coding.roots.join(', ')}) do coding work through the \`coding_session_*\` tools: you brief it, follow it, `
      + 'and review what it changed; you never write the code yourself.'] : []),
    ...(coding.terminal ? [`You can run commands interactively on ${machine}, in a terminal with the person's own `
      + 'access, as far as that computer\'s command rules allow: `terminal_session_start` runs the program you name '
      + '(any folder, the home folder by default), `terminal_session_read` shows its screen and status, and '
      + '`terminal_session_write` types into it. Use `coding_session_close` when finished; do not repeat completed '
      + 'commands.'] : []),
    ...(coding.modelOptions ? ['Refresh these reported choices with coding_session_list before starting either ticket role.',
      coding.modelOptions] : []),
  ].join(' ')
  if (coding.sessions === null) return reach
  if (coding.sessions.length === 0) return `${reach} You hold no open coding sessions there.`
  const listed = coding.sessions.slice(0, SESSIONS_LISTED).map((session) => (session.title === undefined
    ? `${session.sessionId} (${session.status})`
    : `${session.sessionId} ${JSON.stringify(oneLine(session.title, SESSION_TITLE_MAXIMUM))} (${session.status})`))
  const more = coding.sessions.length > SESSIONS_LISTED ? `, and ${coding.sessions.length - SESSIONS_LISTED} more` : ''
  return `${reach} Coding sessions you hold there, as the machine last reported them: ${listed.join('; ')}${more}.`
}

/** The prompt block for these facts, or null when there is nothing to say. */
export const buildExecutorReachBlock = (facts: ExecutorReachFacts | null): string | null => {
  if (!facts) return null
  switch (facts.kind) {
    case 'machines':
      return 'Choose executorId on each machine tool call.\n'
        + facts.machines.map((machine) =>
          `executorId=${machine.executorId}: ${buildExecutorReachBlock(machine.facts)}`,
        ).join('\n')
    case 'bound': {
      // A ticket's machine is its owner's, never the person reading the thread.
      const named = facts.standing
        ? 'a computer available to this agent'
        : facts.executorLabel
          ? `the person's machine, ${JSON.stringify(facts.executorLabel)}`
          : 'the person\'s machine'
      const machine = facts.executorLabel ? `${named},` : named
      const servers = facts.servers === null
        ? ''
        : facts.servers.length > 0
          ? ` (servers: ${facts.servers.join(', ')})`
          : ' (its reviewed policy names no server)'
      const tools = LOCAL_APPS_TOOL_NAMES.map((name) => `\`${name}\``).join(' / ')
      const sentences = [
        ...(facts.repositorySetup ? [
          'This Computer offers repository setup through agent_trigger_create with config.repository.',
        ] : []),
        ...(facts.pair === false ? [] : [`This turn you can use programs on ${machine} through ${tools}${servers}.`]),
        ...(facts.codingSessions
          ? [codingSentences(facts.codingSessions, facts.pair === false ? named : 'that machine')]
          : []),
        // "This machine", never "this session": beside the coding sessions it
        // would read as one of them.
        ...(facts.standing
          ? ['Use any available computer granted to you in Computers. If none is available, follow the workflow '
            + 'instructions and choose a check_back_in time.']
          : []),
        ...(facts.leaseExpiresAt
          ? [`The person can keep using this machine in this conversation until `
            + `${formatUtcMinute(facts.leaseExpiresAt)} or until they end it.`]
          : []),
      ]
      return sentences.join(' ') + (!facts.standing && !facts.leaseExpiresAt
        ? ' Existing machine access needs no additional approval or code.' : '')
    }
    case 'operations': {
      const machine = facts.executorLabel
        ? `the person's machine, ${JSON.stringify(facts.executorLabel)},`
        : 'the person\'s machine'
      const tools = facts.toolNames.map((name) => `\`${name}\``).join(' / ')
      return `The person started this run on ${machine} with ${tools}, already loaded: use them for anything on `
        + 'that computer, which no other tool here reaches. Existing machine access needs no additional approval or code.'
    }
    case 'refused':
      return `${NO_MACHINE_TOOLS} ${REFUSAL_LINES[facts.reason]}`
    case 'standing_refused':
      return `${NO_MACHINE_TOOLS} ${STANDING_POLICY_REFUSAL_SENTENCES[facts.reason]}`
    case 'unbound':
      return `${NO_MACHINE_TOOLS} A person starts them from the composer: Run on executor → Local apps on this machine.`
    case 'ticket_no_computer':
      return `${NO_MACHINE_TOOLS} ${facts.bound
        ? 'The computer bound to this ticket offers you no coding sessions: on its Computers page its owner has '
          + 'to confirm it is theirs, or allow coding sessions and your access.'
        : 'None of the computers granted to you in Computers is online, confirmed by its owner and open to you.'} `
        + 'Do not search for other tools. Comment on the ticket naming what is missing; you are woken again within '
        + 'the hour to try again.'
  }
}

/**
 * The executor's own label may reach the model only where the reply can reach
 * nobody but that person: a DM with no other human member. Anywhere else the
 * facts name the servers and never the machine.
 */
const isPersonsOwnDm = async (
  prisma: PrismaClient,
  channelId: string,
  personUserId: string | null,
): Promise<boolean> => {
  if (!personUserId) return false
  const channel = await prisma.channel.findUnique({
    where: { id: channelId },
    select: { type: true, members: { where: { userId: { not: personUserId } }, select: { id: true }, take: 1 } },
  })
  return channel?.type === 'dm' && channel.members.length === 0
}

const labelFor = (label: string): string | null =>
  label.replace(/\s+/g, ' ').trim().slice(0, EXECUTOR_LABEL_MAXIMUM) || null

/** Both halves of the pair allowed on one live executor. */
const holdsLocalAppsGrant = async (
  prisma: PrismaClient,
  input: { agentId: string; organizationId: string },
): Promise<boolean> => {
  const grants = await prisma.executorAgentOperationGrant.findMany({
    where: {
      agentId: input.agentId,
      executor: { organizationId: input.organizationId, status: { not: 'revoked' } },
      operationKey: { in: [...EXECUTOR_LOCAL_APPS_OPERATION_KEYS] },
      state: 'allowed',
    },
    select: { executorId: true, operationKey: true },
  })
  const keysByExecutor = new Map<string, Set<string>>()
  for (const grant of grants) {
    const keys = keysByExecutor.get(grant.executorId) ?? new Set<string>()
    keys.add(grant.operationKey)
    keysByExecutor.set(grant.executorId, keys)
  }
  return [...keysByExecutor.values()].some((keys) => keys.size === EXECUTOR_LOCAL_APPS_OPERATION_KEYS.length)
}

type ReachBinding = {
  capabilityRevision: { descriptor: unknown }
  executor: { label: string; localMcp?: unknown; pairingOwnerUserId?: string }
  executorId?: string
}

/**
 * The coding sessions this agent holds on the machine for its pairing owner —
 * the one person the tools are offered to, so the one whose owner key the
 * bridge filed them under — from the local-MCP report its last heartbeat
 * carried. A lease is per conversation and a session per owner, so these are
 * the person's sessions with this agent on that machine, wherever they began
 * — and so a title, the first line of a task written perhaps in the person's
 * DM, is carried only when `withTitles` says this is that DM.
 */
const reportedOwnSessions = (
  binding: ReachBinding,
  agentId: string,
  withTitles: boolean,
  /** A ticket's own owner context, for a standing bind: its sessions and no one else's. */
  contextId?: string,
): ExecutorCodingSessionsReach['sessions'] => {
  const { executor, executorId } = binding
  if (!executorId || !executor.pairingOwnerUserId) return null
  const report = ExecutorLocalMcpReportSchema.safeParse(executor.localMcp)
  const listed = report.success
    ? report.data.find((status) => status.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)?.codingSessions
    : undefined
  if (!listed) return null
  const ownerKey = executorCodingSessionOwnerKey(executorId, {
    actorUserId: executor.pairingOwnerUserId, agentId, ...(contextId ? { contextId } : {}),
  })
  return listed
    .filter((session) => session.ownerKey === ownerKey && session.status !== 'closed')
    .map((session) => ({
      sessionId: session.sessionId, status: session.status, ...(withTitles ? { title: session.title } : {}),
    }))
}

/**
 * Derive the facts once the executor toolset is built. `toolNames` is that
 * toolset's `handledNames`: "bound" is said only when the model really holds
 * both tools of the pair, or the coding-session tools, because the toolset
 * can still drop a bound operation (the agent's tool policy, a missing
 * transport key, the coding rule).
 *
 * Session titles come from the machine, so a block that carries them stamps
 * the run's basis with the launch conversation, exactly as the coding tools'
 * own answers do (`hostOutput`, `executor-host-output.ts`).
 */
export const loadExecutorReachFacts = async (
  prisma: PrismaClient,
  input: {
    agentId: string
    channelId: string
    hostOutput: ExecutorHostOutputDisclosure | null
    lease: ExecutorLeaseCarryOutcome | undefined
    organizationId: string
    /** The job's acting person, or null when no person acts. */
    personUserId: string | null
    runId: string
    /** A `ticket.work` run's standing bind, when run setup made one. */
    standing?: TicketWorkMachine | undefined
    toolNames: ReadonlySet<string>
    repositorySetup?: boolean
    machines?: Array<{ executorId: string; label: string; toolNames: ReadonlySet<string>; repositorySetup?: boolean }>
    executorId?: string
  },
): Promise<ExecutorReachFacts | null> => {
  if (input.machines?.length) {
    const machines = []
    for (const machine of input.machines) {
      const facts = await loadExecutorReachFacts(prisma, {
        ...input, machines: undefined, executorId: machine.executorId, toolNames: machine.toolNames,
        repositorySetup: machine.repositorySetup,
      })
      if (facts) machines.push({ executorId: machine.executorId, facts })
    }
    return { kind: 'machines', machines }
  }
  const standing = input.standing?.bound
  if (input.standing && !standing && (!input.lease || input.lease.kind === 'no_lease')) {
    return { kind: 'ticket_no_computer', bound: false }
  }
  const lease: ExecutorLeaseCarryOutcome | undefined = standing
    ? { kind: 'already_bound', lease: null }
    : input.lease
  if (!lease) return null
  if (lease.kind === 'refused') return { kind: 'refused', reason: lease.reason }
  const leaseSummary = lease.kind === 'no_lease' ? null : lease.lease
  // Bound under a lease that has since ended or run out: dispatch fences these.
  if (leaseSummary && !leaseSummary.live) return { kind: 'refused', reason: 'lease_ended' }
  const pair = LOCAL_APPS_TOOL_NAMES.every((name) => input.toolNames.has(name))
  const structured = [...STRUCTURED_CODING_SESSION_TOOL_NAMES].every((name) => input.toolNames.has(name))
  const terminal = [...TERMINAL_SESSION_TOOL_NAMES].every((name) => input.toolNames.has(name))
  const coding = structured || terminal
  if (pair || coding || input.repositorySetup) {
    const [binding, ownDm] = await Promise.all([
      prisma.executorBinding.findFirst({
        where: {
          runId: input.runId, operationKey: EXECUTOR_LOCAL_APPS_OPERATION_KEYS[0],
          ...(input.executorId ? { executorId: input.executorId } : {}),
        },
        select: {
          capabilityRevision: { select: { descriptor: true } },
          executor: { select: { label: true, localMcp: true, pairingOwnerUserId: true } },
          executorId: true,
        },
      }),
      isPersonsOwnDm(prisma, input.channelId, input.personUserId),
    ])
    const descriptor = ExecutorCapabilityDescriptorSchema.safeParse(binding?.capabilityRevision.descriptor)
    const facts = descriptor.success ? descriptor.data.codingSessions : undefined
    // A ticket's work is told only what its policy pinned: Claude Code, in the pinned folders.
    const scope = input.standing?.coding.find((entry) => entry.executorId === binding?.executorId)
    const catalog = scope?.modelCatalog && facts
      ? freshExecutorCodingModelCatalog(scope.modelCatalog, facts.configDigest) : undefined
    const codingSessions: ExecutorCodingSessionsReach | undefined = coding && facts && binding
      ? {
          agents: facts.agents.filter((agent) => (agent === 'terminal' ? terminal : structured)
            && (!scope || scope.codingAgents.includes(agent)))
            .map((agent) => CODING_AGENT_LABELS[agent]),
          roots: facts.rootNames.filter((root) => !scope || scope.allowedRootNames.includes(root)),
          sessions: reportedOwnSessions(binding, input.agentId, ownDm, scope?.contextId),
          ...(scope && catalog && structured
            ? { modelOptions: ticketModelCatalogText(catalog, scope.codingAgents) } : {}),
          ...(terminal && facts.terminalCommands === 'commandRules' ? { terminal: true as const } : {}),
        }
      : undefined
    if ((codingSessions?.modelOptions || codingSessions?.sessions?.some((session) => session.title !== undefined))
      && input.hostOutput) {
      input.hostOutput.sink.addHostOutputScope(input.hostOutput.launchScope)
    }
    const servers = descriptor.success ? descriptor.data.mcpServers ?? [] : null
    // The pair never reaches the bridge: its own tools do, for the one person
    // they are offered to, and the API refuses it to everyone else.
    const bridge = new Set([EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME, ...(facts ? [facts.serverName] : [])])
    return {
      ...(codingSessions ? { codingSessions } : {}),
      executorLabel: ownDm && binding ? labelFor(binding.executor.label) : null,
      kind: 'bound',
      leaseExpiresAt: leaseSummary?.expiresAt ?? null,
      ...(input.repositorySetup ? { repositorySetup: true } : {}),
      ...(pair ? {} : { pair: false as const }),
      servers: servers && servers.filter((server) => !bridge.has(server) && server !== REPOSITORY_SETUP_SERVER),
      ...(standing ? { standing: true as const } : {}),
    }
  }
  // Carried or launched under a live lease, yet the toolset exposed no pair.
  if (leaseSummary) return { kind: 'refused', reason: 'executor_unavailable' }
  // A ticket's machine is bound for coding sessions only, and offers none.
  if (standing) return { kind: 'ticket_no_computer', bound: true }
  // Another bundle is bound: it says nothing about local apps, and names its own tools.
  if (lease.kind === 'already_bound') {
    const operations = [...input.toolNames].filter((name) => name.startsWith('executor_')).sort()
    if (!operations.length) return null
    const [binding, ownDm] = await Promise.all([
      prisma.executorBinding.findFirst({
        where: { runId: input.runId, ...(input.executorId ? { executorId: input.executorId } : {}) },
        select: { executor: { select: { label: true } } },
      }),
      isPersonsOwnDm(prisma, input.channelId, input.personUserId),
    ])
    return { executorLabel: ownDm && binding ? labelFor(binding.executor.label) : null, kind: 'operations',
      toolNames: operations }
  }
  return await holdsLocalAppsGrant(prisma, input) ? { kind: 'unbound' } : null
}
