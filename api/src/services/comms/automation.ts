import type { PrismaClient } from '@prisma/client'
import type { ClientsResponseMode, CommsAutomation, CommsAutomationState } from '@nessie/schemas'
import { listChannelResponders, listStoppedChannelResponders } from '@nessie/team-admin'

/*
 * Whether an agent answers a Clients conversation, derived on read
 * (docs/plans/2026-09-28-comms/event-triggers.md §7). One function decides it
 * for the list, the detail and every other reader, in this order: no live
 * responder — `trigger_paused` when its channel's agent was stopped by its
 * trigger's health, else `off`; paused → the `paused_*` its reason names (a
 * person also when somebody is assigned); a run waiting for approval →
 * `awaiting_approval`; a run in flight → `working`; otherwise `on`.
 */

export type CommsAutomationResponder = { agentId: string; name: string; mode: ClientsResponseMode }

/** The channel's agent whose trigger its health stopped, and why. */
export type CommsAutomationStopped = {
  agentId: string
  name: string
  healthReason: string | null
  healthDetail: string | null
}

export type CommsAutomationFacts = {
  conversation: {
    assignedUserId: string | null
    automationPausedAt: Date | null
    automationPausedReason: string | null
    automationPausedDetail: string | null
    agentThreadId: string | null
  }
  /** The channel's responding agent — its live trigger — if it has one. */
  responder: CommsAutomationResponder | null
  /** With no responder: the channel's agent its trigger's health stopped, if that is why. */
  stopped?: CommsAutomationStopped | null
  /** The channel's activity room. */
  roomChannelId: string | null
  /** The newest in-flight run on the conversation's thread, if any. */
  run: 'waiting_approval' | 'in_flight' | null
  /** The viewer may handle the conversation (a responder or manager grant on every stream). */
  viewerCanHandle: boolean
}

const PAUSED_BY_REASON: Readonly<Record<string, CommsAutomationState>> = {
  agent: 'paused_by_agent',
  limit: 'paused_limit',
  person: 'paused_by_person',
}

const stateOf = (facts: CommsAutomationFacts): CommsAutomationState => {
  if (!facts.responder) return facts.stopped ? 'trigger_paused' : 'off'
  const { conversation } = facts
  // A person always wins: somebody assigned is a person's pause, whatever
  // paused it first.
  if (conversation.assignedUserId) return 'paused_by_person'
  if (conversation.automationPausedAt) {
    return PAUSED_BY_REASON[conversation.automationPausedReason ?? 'person'] ?? 'paused_by_person'
  }
  if (facts.run === 'waiting_approval') return 'awaiting_approval'
  if (facts.run === 'in_flight') return 'working'
  return 'on'
}

export const deriveCommsAutomation = (facts: CommsAutomationFacts): CommsAutomation => {
  const state = stateOf(facts)
  const paused = state.startsWith('paused_')
  const agent = facts.responder
    ? { id: facts.responder.agentId, name: facts.responder.name }
    : state === 'trigger_paused' && facts.stopped ? { id: facts.stopped.agentId, name: facts.stopped.name } : null
  const stopped = state === 'trigger_paused' ? facts.stopped ?? null : null
  return {
    state,
    agent,
    mode: facts.responder?.mode ?? null,
    detail: state === 'paused_by_agent' ? facts.conversation.automationPausedDetail : null,
    activity: facts.roomChannelId && facts.conversation.agentThreadId
      ? { channelId: facts.roomChannelId, threadId: facts.conversation.agentThreadId }
      : null,
    canResume: paused && facts.viewerCanHandle && facts.responder !== null,
    triggerNotice: stopped?.healthDetail ?? null,
    triggerHealthReason: stopped?.healthReason ?? null,
  }
}

/** Run statuses that hold a thread's slot: the run is still working, or parked for a person. */
const IN_FLIGHT = ['pending', 'running', 'waiting_approval', 'waiting_input'] as const

/**
 * The responders of a page's channels, the ones their triggers' health
 * stopped, and the runs in flight on a page's threads, in three queries
 * whatever the page's size, so a list never issues a query per row.
 */
export const loadCommsAutomationContext = async (
  prisma: PrismaClient,
  input: { endpointIds: readonly string[]; threadIds: readonly string[] },
) => {
  const [responders, stopped, runs] = await Promise.all([
    listChannelResponders(prisma, input.endpointIds),
    listStoppedChannelResponders(prisma, input.endpointIds),
    input.threadIds.length === 0 ? [] : prisma.run.findMany({
      where: { threadId: { in: [...new Set(input.threadIds)] }, status: { in: [...IN_FLIGHT] } },
      select: { threadId: true, status: true },
    }),
  ])
  const responderByEndpoint = new Map(responders.map((row) => [row.endpointId, {
    agentId: row.agentId, name: row.agentName, mode: row.mode,
  } satisfies CommsAutomationResponder]))
  const stoppedByEndpoint = new Map(stopped.map((row) => [row.endpointId, {
    agentId: row.agentId, name: row.agentName, healthReason: row.healthReason, healthDetail: row.healthDetail,
  } satisfies CommsAutomationStopped]))
  const runByThread = new Map<string, 'waiting_approval' | 'in_flight'>()
  for (const run of runs) {
    // Waiting for a person outranks working: it is what someone must act on.
    if (run.status === 'waiting_approval') runByThread.set(run.threadId, 'waiting_approval')
    else if (!runByThread.has(run.threadId)) runByThread.set(run.threadId, 'in_flight')
  }
  return {
    responderOf: (endpointId: string) => responderByEndpoint.get(endpointId) ?? null,
    stoppedOf: (endpointId: string) => stoppedByEndpoint.get(endpointId) ?? null,
    runOf: (threadId: string | null) => (threadId ? runByThread.get(threadId) ?? null : null),
  }
}

type AutomationConversation = CommsAutomationFacts['conversation'] & {
  streams: ReadonlyArray<{ stream: { endpointId: string; endpoint: { roomChannelId: string | null } } }>
}

/** One conversation's `automation`, from a page's loaded context. */
export const commsConversationAutomation = (
  conversation: AutomationConversation,
  context: Awaited<ReturnType<typeof loadCommsAutomationContext>>,
  viewerCanHandle: boolean,
): CommsAutomation => {
  const answered = conversation.streams.find(({ stream }) => context.responderOf(stream.endpointId))
    ?? conversation.streams.find(({ stream }) => context.stoppedOf(stream.endpointId))
    ?? conversation.streams[0]
  return deriveCommsAutomation({
    conversation,
    responder: answered ? context.responderOf(answered.stream.endpointId) : null,
    stopped: answered ? context.stoppedOf(answered.stream.endpointId) : null,
    roomChannelId: answered?.stream.endpoint.roomChannelId ?? null,
    run: context.runOf(conversation.agentThreadId),
    viewerCanHandle,
  })
}
