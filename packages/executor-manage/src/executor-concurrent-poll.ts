import type { Prisma, PrismaClient } from '@prisma/client'
import {
  EXECUTOR_AGENT_NAME_MAX_CHARS,
  EXECUTOR_SESSION_CLOSE_MAXIMUM,
  type ExecutorCommandCapacity,
  type ExecutorCommandCancellationTarget,
  type ExecutorCommandEnvelope,
  type ExecutorCommandWait,
  type ExecutorDaemonConcurrentCommandPollResponse,
  type ExecutorSessionClose,
} from '@nessie/schemas'

import { pollExecutorCommandCancellations } from './executor-command-cancellation.js'
import { selectExecutorCommandsForCapacity, type ExecutorCapacityCandidate } from './executor-command-capacity.js'
import { prepareExecutorCommandAuthority, type ExecutorCommandAuthorityDeps } from './executor-command-authority.js'
import { pollExecutorCommandInTransaction, settleClosedSessionCommands } from './executor-commands.js'
import { authorizeExecutorDaemonControlCall } from './executor-daemon.js'
import { closeExecutorRunSessions } from './executor-run-sessions.js'

/**
 * Nessie's half of the concurrent command poll
 * (`docs/sessions-and-concurrency.md`, "The poll request" and "The answer").
 *
 * The signature covers every field the daemon sent. The answer hands out
 * queued commands up to the free capacity (`executor-command-capacity.ts`),
 * each with its session and the agent's display name; cancels only commands
 * the poll named; and closes the sessions Nessie ended and the ones the owner
 * stopped on the computer. A command the daemon holds stays out of
 * `commands`: it already has it.
 */

export type ExecutorConcurrentPollInput = {
  activeCommands: ExecutorCommandCancellationTarget[]
  capacity: ExecutorCommandCapacity
  concurrency: 1
  connectionEpoch: string
  executorId: string
  observedAt: string
  signature: string
  stoppedSessions?: string[]
  waiting?: ExecutorCommandWait[]
}

type SessionId = ExecutorSessionClose['sessionId']

/** How long after a close first goes out it is repeated, since a poll answer can be lost. */
export const EXECUTOR_SESSION_CLOSE_REPEAT_MS = 2 * 60_000
/** How many queued commands one poll considers before choosing by capacity and share. */
const CANDIDATE_WINDOW = 256

const readCandidates = async (
  tx: Prisma.TransactionClient, executorId: string, now: Date, held: readonly string[],
) => {
  const [ready, heldRows] = await Promise.all([
    tx.executorCommand.findMany({
      where: {
        binding: { executorId }, payloadExpiresAt: { gt: now }, queueJob: { status: 'processing' },
        state: 'leased', ...(held.length ? { id: { notIn: [...held] } } : {}),
        OR: [{ runSessionId: null }, { runSession: { closedAt: null } }],
      },
      orderBy: { createdAt: 'asc' },
      take: CANDIDATE_WINDOW,
      select: {
        id: true, createdAt: true, humanAuthority: true, runSessionId: true,
        runSession: { select: { actorUserId: true } },
        binding: { select: { operationKey: true, runId: true,
          executor: { select: { organization: { select: { externalOrgId: true } } } } } },
      },
    }),
    held.length ? tx.executorCommand.findMany({
      where: { id: { in: [...held] }, binding: { executorId } },
      select: {
        runSessionId: true, runSession: { select: { actorUserId: true } }, binding: { select: { runId: true } },
      },
    }) : Promise.resolve([]),
  ])
  const sessionOf = (row: { runSessionId: string | null; binding: { runId: string } }) =>
    row.runSessionId ?? `run:${row.binding.runId}`
  return {
    held: heldRows.map((row) => ({ sessionId: sessionOf(row), personKey: row.runSession?.actorUserId ?? null })),
    ready: ready.map((row) => ({
      authority: { id: row.id, humanAuthority: row.humanAuthority, binding: { executor: row.binding.executor } },
      candidate: {
        commandId: row.id, createdAt: row.createdAt, operationKey: row.binding.operationKey,
        sessionId: sessionOf(row), personKey: row.runSession?.actorUserId ?? null,
      } satisfies ExecutorCapacityCandidate,
    })),
  }
}

/** What the poll says each held command waits for; a held command it does not list is running. */
const recordWaiting = async (
  tx: Prisma.TransactionClient, executorId: string, held: readonly string[], waiting: readonly ExecutorCommandWait[],
): Promise<void> => {
  if (held.length === 0) return
  const scope = { binding: { executorId }, state: { not: 'result_acknowledged' as const } }
  const running = held.filter((id) => !waiting.some((entry) => entry.commandId === id))
  if (running.length) {
    await tx.executorCommand.updateMany({
      where: { ...scope, id: { in: running }, daemonWaitingFor: { not: null } }, data: { daemonWaitingFor: null },
    })
  }
  for (const kind of ['start', 'owner'] as const) {
    const ids = waiting.filter((entry) => entry.for === kind && held.includes(entry.commandId))
      .map((entry) => entry.commandId)
    if (ids.length) {
      await tx.executorCommand.updateMany({
        where: { ...scope, id: { in: ids }, NOT: { daemonWaitingFor: kind } }, data: { daemonWaitingFor: kind },
      })
    }
  }
}

/**
 * The closes this answer carries: every session the owner stopped (closed now
 * if it was open), then the sessions Nessie closed — until a short while
 * after the first answer carried one, and for as long as the daemon still
 * holds a command of it.
 */
const sessionCloses = async (
  tx: Prisma.TransactionClient, executorId: string, stopped: readonly string[], held: readonly string[], now: Date,
): Promise<ExecutorSessionClose[]> => {
  if (stopped.length) {
    await closeExecutorRunSessions(tx, { executorId, ids: [...stopped] }, 'owner_stopped', now)
  }
  const closes = new Map<string, ExecutorSessionClose>(stopped.map((sessionId) => [
    sessionId, { sessionId: sessionId as SessionId, reason: 'owner_stopped' },
  ] as [string, ExecutorSessionClose]))
  const repeatSince = new Date(now.getTime() - EXECUTOR_SESSION_CLOSE_REPEAT_MS)
  const ended = await tx.executorRunSession.findMany({
    where: {
      executorId, closedAt: { not: null },
      OR: [
        { closeDeliveredAt: null },
        { closeDeliveredAt: { gt: repeatSince } },
        ...(held.length ? [{ commands: { some: { id: { in: [...held] } } } }] : []),
      ],
    },
    orderBy: { closedAt: 'asc' },
    take: EXECUTOR_SESSION_CLOSE_MAXIMUM,
    select: { id: true, closeReason: true, closeDeliveredAt: true },
  })
  for (const session of ended) {
    if (closes.size >= EXECUTOR_SESSION_CLOSE_MAXIMUM) break
    if (!closes.has(session.id)) {
      closes.set(session.id, { sessionId: session.id as SessionId, reason: session.closeReason ?? 'run_ended' })
    }
  }
  const firstTime = ended.filter((session) => !session.closeDeliveredAt).map((session) => session.id)
  if (firstTime.length) {
    await tx.executorRunSession.updateMany({ where: { id: { in: firstTime } }, data: { closeDeliveredAt: now } })
  }
  return [...closes.values()].slice(0, EXECUTOR_SESSION_CLOSE_MAXIMUM)
}

/** The session and agent a delivered command carries; only a concurrent answer may. */
const carry = async (
  tx: Prisma.TransactionClient, envelope: ExecutorCommandEnvelope,
): Promise<ExecutorCommandEnvelope> => {
  const command = await tx.executorCommand.findUnique({
    where: { id: envelope.commandId },
    select: { runSessionId: true, binding: { select: { run: { select: { agent: { select: { name: true } } } } } } },
  })
  const agentName = command?.binding.run.agent.name.trim().slice(0, EXECUTOR_AGENT_NAME_MAX_CHARS).trim()
  return {
    ...envelope,
    ...(command?.runSessionId ? { sessionId: command.runSessionId as SessionId } : {}),
    ...(agentName ? { agentName } : {}),
  }
}

export const pollAuthorizedExecutorConcurrent = async (
  prisma: PrismaClient,
  encryptionSecret: import('@nessie/runtime').EncryptionKeyRingInput,
  input: ExecutorConcurrentPollInput,
  now = new Date(),
  deps: ExecutorCommandAuthorityDeps = {},
): Promise<ExecutorDaemonConcurrentCommandPollResponse> => {
  const startedAt = Date.now()
  // Every field the daemon sent is signed, optional ones exactly when present.
  const { signature, ...fields } = input
  const payload = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined))
  const control = {
    connectionEpoch: input.connectionEpoch, executorId: input.executorId, observedAt: input.observedAt,
    payload, signature, type: 'poll' as const,
  }
  const held = input.activeCommands.map((target) => target.commandId)
  const candidates = await authorizeExecutorDaemonControlCall(prisma, control,
    (tx) => readCandidates(tx, input.executorId, now, held), now)
  const chosen = new Set(selectExecutorCommandsForCapacity(
    candidates.ready.map((entry) => entry.candidate), input.capacity, candidates.held,
  ).map((candidate) => candidate.commandId))
  // Each command's person is admitted outside the lock, as the one-command poll does.
  const prepared = await Promise.all(candidates.ready.filter((entry) => chosen.has(entry.candidate.commandId))
    .map((entry) => prepareExecutorCommandAuthority(entry.authority, deps.humanAuthority)))
  const preparedAt = new Date(now.getTime() + Date.now() - startedAt)
  return authorizeExecutorDaemonControlCall(prisma, control, async (tx) => {
    await recordWaiting(tx, input.executorId, held, input.waiting ?? [])
    const sessionClose = await sessionCloses(tx, input.executorId, input.stoppedSessions ?? [], held, preparedAt)
    const cancellations = await pollExecutorCommandCancellations(tx, input.executorId, input.activeCommands)
    await settleClosedSessionCommands(tx, encryptionSecret, input.executorId, preparedAt)
    const commands: ExecutorCommandEnvelope[] = []
    for (const command of prepared) {
      if (!command) continue
      const envelope = await pollExecutorCommandInTransaction(
        tx, encryptionSecret, input.executorId, preparedAt, command)
      if (envelope) commands.push(await carry(tx, envelope))
    }
    return { commands, cancellations, sessionClose }
  }, preparedAt)
}
