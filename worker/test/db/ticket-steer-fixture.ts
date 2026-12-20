import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import { recordManualStartDelivery } from '@nessie/db'
import {
  AuthorizedActionContextSchema, PERSON_MESSAGE_AUTHORSHIP, RunExecuteJobPayloadSchema, type AuthorizedActionContext,
} from '@nessie/schemas'

import { recordHandledChatIngress } from '../../test-harness/handled-chat-ingress.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { runAgentConversationMoveTool } from '../../src/run/pa-tools/agent-conversation-move.js'
import { runAgentConversationSendTool } from '../../src/run/pa-tools/agent-conversation-send.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { persistResolvedReplyAnchor, resolveReplyRootMessageId } from '../../src/run/execute/reply-placement.js'
import type { StoredConversationMessage } from '../../src/run/execute/conversation-types.js'
import { buildModelPrompt } from '../../src/run/execute/prompt.js'
import { loadRunContext } from '../../src/run/execute/run-context.js'
import {
  messageRequest, triggerWordsDigestOf, wordsDigest, type RunRequest,
} from '../../src/run/execute/trigger-words.js'
import type { RunContext } from '../../src/run/execute/types.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { drainTicketJobs, finishRuns, move, newTask, type TicketWorkSeed } from './ticket-work-fixture.js'

/**
 * Turns a person takes with an agent, as the ticket steer and the move tool
 * see them (docs/plans/2026-12-17-agent-conversation-organisation.md → D2
 * "Answering", D3). Every turn is admitted as chat ingress admits it
 * (`recordHandledChatIngress`: a manual trigger and a `conversation_message`
 * delivery naming the message and its sender), every Restart as
 * `POST /api/runs/:id/restart` admits it (a `run_restart` delivery naming who
 * pressed it), every Continue as a resume makes it (no delivery of its own),
 * and every anchor is resolved in memory and persisted as run setup does. A
 * typed turn's run holds the digest of the words it was asked
 * (`trigger-words.ts`); a Restart or Continue, and any run a test sets up with
 * `setUpRun`, takes it as `run-job.ts` and run setup do.
 */

/** A conversation the person talks to an agent in. */
export type Room = { agentId: string; channelId: string; threadId: string; projectId: string | null }

export type Turn = Room & { context: BuiltinToolRuntimeContext; messageId: string; runId: string; userId: string;
  actorContext: AuthorizedActionContext; anchor: string | null }

const rawActor = (s: TicketWorkSeed, userId: string, room: Room, agentCredentialId?: string) => AuthorizedActionContextSchema.parse({
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  actionContext: { agentId: room.agentId, channelId: room.channelId, effectiveUserId: userId, requestId: randomUUID(),
    teamId: s.teamId, threadId: room.threadId, ...(agentCredentialId ? { agentCredentialId } : {}) },
  tenant: { channelId: room.channelId, organizationId: s.organizationId, teamId: s.teamId },
})

/**
 * The tools' view of a run: the person whose turn is open, who pressed Restart
 * or Continue if anyone did, the anchor run setup resolved in memory and the
 * trigger words it read.
 */
const toolContext = (prisma: PrismaClient, s: TicketWorkSeed, turn: Omit<Turn, 'context'>, read: string | null,
  resumedByUserId?: string, batchMessageIds?: string[]): BuiltinToolRuntimeContext => {
  // The person's own turn is open on the run, as `openRunRequestedReads` opens it.
  const consumedSources = createConsumedSourceSink()
  consumedSources.openRequestedReads({ messageId: turn.messageId, scopeKeys: new Set(), userId: turn.userId })
  return {
    actorContext: turn.actorContext,
    agentId: turn.agentId,
    agentKind: 'shared',
    channel: { id: turn.channelId, organizationId: s.organizationId, projectId: turn.projectId },
    consumedSources,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: { id: turn.runId, interactive: true, messageId: turn.messageId, threadId: turn.threadId,
      ...(resumedByUserId ? { resumedByUserId } : {}), ...(batchMessageIds ? { batchMessageIds } : {}) },
    runContext: { ...(turn.anchor ? { replyRootMessageId: turn.anchor } : {}), triggerContentDigest: read },
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
}

/** A message in `room` as the person's composer writes it, and as a connected app sends it for them. */
export const personMessage = (prisma: PrismaClient, room: Room, userId: string, words: string,
  options: { rootMessageId?: string | null } = {}) => prisma.message.create({ data: {
  threadId: room.threadId, role: 'user', userId, content: words, rootMessageId: options.rootMessageId ?? null,
  metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP },
}, select: { id: true, rootMessageId: true } })

/**
 * The person types a message in `room` and the run it starts is running.
 * `admit: false` leaves it without chat ingress: automation's shape.
 * `agentCredentialId` is the app that sent it for them over MCP, which the
 * run's actor context carries.
 */
export const typedTurn = async (prisma: PrismaClient, s: TicketWorkSeed, room: Room, input: {
  words: string
  userId?: string
  /** The card or message the person replied under. */
  rootMessageId?: string
  /** An earlier exchange Jev placed a top-level message's answer under. */
  earlierThreadRoot?: string
  restricted?: boolean
  admit?: boolean
  agentCredentialId?: string
  /** Other messages the job carries as its batch. */
  batchMessageIds?: string[]
}): Promise<Turn> => {
  const userId = input.userId ?? s.editorId
  const message = await personMessage(prisma, room, userId, input.words, { rootMessageId: input.rootMessageId })
  if (input.restricted) {
    await prisma.messageBasisScope.create({ data: { messageId: message.id, organizationId: s.organizationId,
      scopeType: 'project', scopeId: randomUUID() } })
  }
  const run = await prisma.run.create({ data: { agentId: room.agentId, threadId: room.threadId, status: 'running',
    triggerMessageId: message.id } })
  const task = await prisma.task.create({ data: { agentId: room.agentId, organizationId: s.organizationId,
    runId: run.id, title: `run ${run.id.slice(0, 8)}` } })
  const admit = input.admit ?? true
  const actor = rawActor(s, userId, room, input.agentCredentialId)
  const actorContext = admit ? await prepareLocalFixtureActor(prisma, actor) : actor
  if (admit) {
    const payload = RunExecuteJobPayloadSchema.parse({ actorContext, agentId: room.agentId, interactive: true,
      messageId: message.id, runId: run.id, taskId: task.id, threadId: room.threadId })
    await prisma.$transaction((tx) => recordHandledChatIngress(tx, payload, room.channelId, input.words))
  }
  const anchor = resolveReplyRootMessageId(message, null, null, input.earlierThreadRoot) ?? null
  await persistResolvedReplyAnchor(prisma, run.id, anchor ?? undefined)
  const turn = { ...room, actorContext, messageId: message.id, runId: run.id, userId, anchor }
  const batch = input.batchMessageIds ? [message.id, ...input.batchMessageIds] : undefined
  return { ...turn, context: toolContext(prisma, s, turn, wordsDigest(input.words), undefined, batch) }
}

/**
 * Restart pressed on a finished turn, as `restartRun` admits it: a
 * `run_restart` receipt by the presser naming the run it replays, and a new
 * run of the same message keeping its anchor and acting in the presser's own
 * context (`resolveRunReplayContext`), not the original's. `claimedPresser` is
 * who the queued job says pressed it.
 */
export const restartOf = async (prisma: PrismaClient, s: TicketWorkSeed, turn: Turn, presserId: string,
  claimedPresser = presserId): Promise<Turn> => {
  const original = await prisma.run.update({ where: { id: turn.runId }, data: { status: 'completed' } })
  const presser = await prepareLocalFixtureActor(prisma, rawActor(s, presserId, turn))
  const successorId = randomUUID()
  const receipt = await prisma.$transaction((tx) => recordManualStartDelivery(tx, presser,
    { agentId: turn.agentId }, { kind: 'run_restart', actionKey: successorId, subjectId: turn.runId }))
  await prisma.run.create({ data: { id: successorId, triggerDeliveryId: receipt.triggerDeliveryId,
    agentId: turn.agentId, threadId: turn.threadId, status: 'running', triggerMessageId: turn.messageId,
    restartOfRunId: turn.runId, replyRootMessageId: original.replyRootMessageId } })
  const next = { ...turn, actorContext: presser, runId: successorId }
  return replayedRun(prisma, { ...next, context: toolContext(prisma, s, next, null, claimedPresser) })
}

/**
 * Continue pressed on a paused turn, as a resume makes it: a new run of the
 * same message continuing the first, holding its trigger but no delivery of
 * its own, the job naming who pressed it.
 */
export const continueOf = async (prisma: PrismaClient, turn: Turn, s: TicketWorkSeed,
  presserId: string): Promise<Turn> => {
  const original = await prisma.run.update({ where: { id: turn.runId }, data: { status: 'completed' } })
  const successor = await prisma.run.create({ data: { agentId: turn.agentId, threadId: turn.threadId,
    status: 'running', triggerMessageId: turn.messageId, triggerId: original.triggerId,
    continuationOfRunId: turn.runId, replyRootMessageId: original.replyRootMessageId } })
  const next = { ...turn, runId: successor.id }
  return replayedRun(prisma, { ...next, context: toolContext(prisma, s, next, null, presserId) })
}

/**
 * The run as `run-job.ts` sets it up: the request it is asked (`request`, the
 * message's words as the job read them before the claim, or other words),
 * then setup reads the conversation now and builds the prompt from both,
 * taking the run's trigger words by the production rule
 * (`triggerWordsDigestOf`). Returns the prompt.
 */
export const setUpRun = async (prisma: PrismaClient, turn: Turn, request: RunRequest) => {
  const rows = await prisma.message.findMany({ where: { threadId: turn.threadId, deletedAt: null },
  orderBy: { createdAt: 'asc' }, select: { id: true, role: true, content: true } })
  const conversation: StoredConversationMessage[] = rows.map((row) => ({ ...row }))
  const context = {
    agent: { agentKind: 'shared', effort: 'medium', executionMode: 'inference', id: turn.agentId, model: null,
      name: 'Agent', parentAgentId: null, provider: null, systemPrompt: null },
    boundAgentIds: [],
    channel: { id: turn.channelId, organizationId: 'o', projectId: turn.projectId, teamId: 't',
      systemChannelType: null, visibility: 'public' },
    consumedSources: createConsumedSourceSink(),
    run: { id: turn.runId, threadId: turn.threadId, createdAt: new Date(), replyPlacement: null },
    task: { id: 'task' },
  } as unknown as RunContext
  const prompt = buildModelPrompt(conversation, context, request.prompt, null)
  turn.context.runContext = { ...turn.context.runContext!,
    triggerContentDigest: triggerWordsDigestOf(request) }
  return prompt
}

/**
 * A Restart's or Continue's new run, set up as a run is: the earlier run's
 * reply is already in the thread after the message (`restartRun` keeps it),
 * the job reads the message's words as they are now, and setup takes the
 * trigger words by the production rule.
 */
const replayedRun = async (prisma: PrismaClient, turn: Turn): Promise<Turn> => {
  await prisma.message.create({ data: { threadId: turn.threadId, role: 'assistant', agentId: turn.agentId,
    content: 'On it.', rootMessageId: turn.anchor } })
  const asked = await prisma.message.findUniqueOrThrow({ where: { id: turn.messageId }, select: { content: true } })
  await setUpRun(prisma, turn, messageRequest(asked.content))
  return turn
}

/** The work's "Started work" card, as the started job wrote it, and the conversation it is in. */
const cardOf = async (prisma: PrismaClient, workId: string) => {
  const card = await prisma.message.findFirstOrThrow({
    where: { metadata: { path: ['ticketWorkStarted', 'workId'], equals: workId } },
    select: { id: true, threadId: true, agentId: true, thread: { select: { channel: { select: {
      id: true, projectId: true } } } } },
  })
  const room: Room = { agentId: card.agentId!, channelId: card.thread.channel.id, threadId: card.threadId,
    projectId: card.thread.channel.projectId }
  return { id: card.id, room }
}

export const userRows = (prisma: PrismaClient, threadId: string) =>
  prisma.message.findMany({ where: { threadId, role: 'user' }, orderBy: { createdAt: 'asc' } })

export const send = (turn: Turn, conversation: string) =>
  runAgentConversationSendTool(turn.context, { conversation, message: 'model words, never used' })

/**
 * The move tool on a typed turn, with the run context the job loads for its
 * run: the card it posts in the chat is stamped from it.
 */
export const moveUpdates = async (prisma: PrismaClient, turn: Turn, args: { to: string; sources?: string[] }) => {
  const task = await prisma.task.findFirstOrThrow({ where: { runId: turn.runId }, select: { id: true } })
  const payload = RunExecuteJobPayloadSchema.parse({ actorContext: turn.actorContext, agentId: turn.agentId,
    interactive: true, messageId: turn.messageId, runId: turn.runId, taskId: task.id, threadId: turn.threadId })
  const loaded = await loadRunContext(prisma, { ...payload, actorContext: turn.actorContext })
  if (!loaded) throw new Error('moveUpdates: the turn has no run')
  return runAgentConversationMoveTool({ ...turn.context, runContext: { ...loaded,
    consumedSources: turn.context.consumedSources!, replyRootMessageId: turn.anchor ?? undefined } }, args)
}

/** Ticket work started by the editor moving it, with its card in the editor's DM with the agent. */
export const startedWork = async (prisma: PrismaClient, s: TicketWorkSeed, seen: Set<string>, title: string) => {
  const task = await newTask(prisma, s, { title })
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)
  return { work, card: await cardOf(prisma, work.id) }
}

/** A second editor of the board, in the same team. */
export const colleagueOf = async (prisma: PrismaClient, s: TicketWorkSeed) => {
  const user = await prisma.user.create({ data: { displayName: 'Colleague',
    email: `ticket-work-colleague-${randomUUID()}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: s.organizationId, userId: user.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: user.id } })
  await prisma.projectMember.create({ data: { projectId: s.projectId, userId: user.id } })
  return user.id
}

/** A chat message steered into a running run, as `claimSteeringMessages` records it on the run's task. */
export const steerInto = async (prisma: PrismaClient, runId: string, messageId: string) => {
  const task = await prisma.task.findFirstOrThrow({ where: { runId }, select: { id: true } })
  // `RUN_STEERED_EVENT` (`@nessie/db`, thread-run-claim.ts) is not exported from the package.
  await prisma.taskEvent.create({ data: { taskId: task.id, eventType: 'run.steered',
    payload: { runId, messageIds: [messageId] } } })
}

/**
 * Waits, a bounded while, until `waiters` sessions are queued on a card's lock
 * (`lockTicketWorkCard`): the contention itself, read from `pg_locks` on a
 * pooled connection of its own, never inferred from rows that did not change.
 */
export const waitForCardLockWaiters = async (prisma: PrismaClient, workId: string, waiters = 1) => {
  const deadline = Date.now() + 10_000
  for (;;) {
    const [row] = await prisma.$queryRaw<Array<{ waiting: number }>>(Prisma.sql`
      SELECT count(*)::int AS waiting
      FROM pg_locks l, (SELECT hashtextextended(${`ticket-work-card:${workId}`}, 0) AS k) h
      WHERE l.locktype = 'advisory' AND NOT l.granted AND l.objsubid = 1
        AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
        AND l.classid = ((h.k >> 32) & 4294967295)::oid AND l.objid = (h.k & 4294967295)::oid`)
    if ((row?.waiting ?? 0) >= waiters) return
    if (Date.now() > deadline) throw new Error(`no ${waiters} session(s) waited for the card's lock`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

export const NOT_OWN = /Only a message the person typed to you on their own turn/
export const WROTE_AGAIN =
  /wrote to you more than once in this turn.*again as one message, or point them to the ticket/
export const CHANGED_MEANWHILE = /edited or deleted after you read it, so nothing was sent/
export const READ_UNKNOWN = /still reads as it did when you read it cannot be checked on this turn, so nothing was sent/
export const NO_WORDS = /has no words to pass on, and attachments are never passed on, so nothing was sent/
export const EDITED = /An earlier version of their message was already passed on.*correction belongs on the ticket/
