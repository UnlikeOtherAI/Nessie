import type { PrismaClient } from '@prisma/client'
import type { CommsAgentMode, CommsAutomation, CommsAutomationState } from '@nessie/schemas'
import { listChannelResponders, SmsE164 } from '@nessie/team-admin'

/*
 * Whether an agent answers a Clients conversation, derived on read
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §2). One function decides
 * it for the list, the detail and every other reader, in this order: no
 * responder agent → `off`; paused → the `paused_*` its reason names (a person
 * also when somebody is assigned); a run waiting for approval →
 * `awaiting_approval`; a run in flight → `working`; otherwise `on`.
 */

export type CommsAutomationResponder = { agentId: string; name: string; mode: CommsAgentMode }

export type CommsAutomationFacts = {
  conversation: {
    replyOwnerAgentId?: string | null
    assignedUserId: string | null
    automationPausedAt: Date | null
    automationPausedReason: string | null
    automationPausedDetail: string | null
    agentThreadId: string | null
  }
  /** The channel's agent in `draft` or `auto`, if it has one. */
  responder: CommsAutomationResponder | null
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
  authority: 'paused_authority',
  person: 'paused_by_person',
}

const stateOf = (facts: CommsAutomationFacts): CommsAutomationState => {
  if (!facts.responder) return 'off'
  const { conversation } = facts
  // A person always wins: somebody assigned is a person's pause, whatever
  // paused it first.
  if (conversation.assignedUserId) return 'paused_by_person'
  if (conversation.automationPausedAt) {
    return PAUSED_BY_REASON[conversation.automationPausedReason ?? 'person'] ?? 'paused_by_person'
  }
  if (conversation.replyOwnerAgentId && conversation.replyOwnerAgentId !== facts.responder.agentId) return 'paused_authority'
  if (facts.run === 'waiting_approval') return 'awaiting_approval'
  if (facts.run === 'in_flight') return 'working'
  return 'on'
}

export const deriveCommsAutomation = (facts: CommsAutomationFacts): CommsAutomation => {
  const state = stateOf(facts)
  const paused = state.startsWith('paused_')
  return {
    state,
    agent: facts.responder ? { id: facts.responder.agentId, name: facts.responder.name } : null,
    mode: facts.responder?.mode ?? null,
    detail: state === 'paused_by_agent' ? facts.conversation.automationPausedDetail : null,
    activity: facts.roomChannelId && facts.conversation.agentThreadId
      ? { channelId: facts.roomChannelId, threadId: facts.conversation.agentThreadId }
      : null,
    canResume: paused && facts.viewerCanHandle && facts.responder !== null,
  }
}

/** Run statuses that hold a thread's slot: the run is still working, or parked for a person. */
const IN_FLIGHT = ['pending', 'running', 'waiting_approval', 'waiting_input'] as const

/**
 * The responders of a page's channels and the runs in flight on a page's
 * threads, in two queries whatever the page's size, so a list never issues a
 * query per row.
 */
export const loadCommsAutomationContext = async (
  prisma: PrismaClient,
  input: { endpointIds: readonly string[]; threadIds: readonly string[] },
) => {
  const [responders, runs] = await Promise.all([
    listChannelResponders(prisma, input.endpointIds),
    input.threadIds.length === 0 ? [] : prisma.run.findMany({
      where: { threadId: { in: [...new Set(input.threadIds)] }, status: { in: [...IN_FLIGHT] } },
      select: { threadId: true, status: true },
    }),
  ])
  const responderByEndpoint = new Map(responders.map((row) => [row.endpointId, {
    agentId: row.agentId, name: row.agentName, mode: row.mode,
  } satisfies CommsAutomationResponder]))
  const runByThread = new Map<string, 'waiting_approval' | 'in_flight'>()
  for (const run of runs) {
    // Waiting for a person outranks working: it is what someone must act on.
    if (run.status === 'waiting_approval') runByThread.set(run.threadId, 'waiting_approval')
    else if (!runByThread.has(run.threadId)) runByThread.set(run.threadId, 'in_flight')
  }
  return {
    responderOf: (endpointId: string) => responderByEndpoint.get(endpointId) ?? null,
    runOf: (threadId: string | null) => (threadId ? runByThread.get(threadId) ?? null : null),
  }
}

type AutomationConversation = CommsAutomationFacts['conversation'] & {
  streams: ReadonlyArray<{ stream: { endpointId: string; customerAddress: string;
    endpoint: { roomChannelId: string | null; provider: string } } }>
}

/** One conversation's `automation`, from a page's loaded context. */
export const commsConversationAutomation = (
  conversation: AutomationConversation,
  context: Awaited<ReturnType<typeof loadCommsAutomationContext>>,
  viewerCanHandle: boolean,
): CommsAutomation => {
  const eligible = conversation.streams.filter(({ stream }) => stream.endpoint.provider !== 'sms'
    || SmsE164.safeParse(stream.customerAddress).success)
  const currentOwner = conversation.replyOwnerAgentId
  const answered = (currentOwner
    ? eligible.find(({ stream }) => context.responderOf(stream.endpointId)?.agentId === currentOwner)
    : null) ?? eligible.find(({ stream }) => context.responderOf(stream.endpointId)) ?? eligible[0]
  return deriveCommsAutomation({
    conversation,
    responder: answered ? context.responderOf(answered.stream.endpointId) : null,
    roomChannelId: answered?.stream.endpoint.roomChannelId ?? null,
    run: context.runOf(conversation.agentThreadId),
    viewerCanHandle,
  })
}
