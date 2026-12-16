import { reconcilePersistentCodingSourceExpiry } from '@nessie/runtime'
import type { Prisma, PrismaClient } from '@prisma/client'
import { reportedExecutorCodingSessions, writeAuditEntryInTransaction } from '@nessie/db'
import {
  EXISTING_CODING_SESSION_OWNER_KEY,
  EXECUTOR_CODING_SESSION_CLOSE_MAXIMUM,
  EXECUTOR_CODING_SESSION_REPORT_MAXIMUM,
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  ExecutorLocalMcpReportSchema,
  type AuthorizedActionContext,
  type ExecutorCodingSessionCloseReason,
  type ExecutorLocalMcpReport,
} from '@nessie/schemas'

import { requireHumanActor } from './executor-access.js'
import {
  executorCodingSessionOwnerKey,
  executorCodingSessionsAllowed,
  reviewedCodingSessionsServer,
  type ExecutorCodingSessionOwner,
} from './executor-coding-session-owner.js'
import { EXECUTOR_ERROR_CODES, ExecutorError } from './executor-errors.js'
import { EXECUTOR_HEARTBEAT_FRESHNESS_MS } from './executor-liveness.js'
import { recordOpenCodingCloseTargets, withdrawalCommandBoundaries } from './executor-coding-close-inventory.js'
import { getExecutorForManagement } from './executor-records.js'
import { prepareExecutorPrivateSessionOwner, consumeExecutorPrivateSessionOwner } from './executor-private-session-owner.js'
import { requireHostSession } from './executor-session-access.js'
import { localTicketSessionKeysForWithdrawal } from './local-ticket-session-withdrawal.js'

/**
 * The control plane's half of coding-session teardown
 * (docs/executor-protocol/host-coding-sessions-containment.md → "Teardown reaches the
 * machine"). Sessions outlive runs, so when an owner's authority to drive
 * them ends — their last lease on the machine, the agent's access, the
 * machine itself — a close request is written in the transaction that ends
 * it, and every heartbeat answers with the executor's unresolved requests as
 * `codingSessionClose` until a local-MCP report taken after the request no
 * longer lists what it names, or for a day at most.
 *
 * Only a private executor's pairing owner can ever have driven the bridge
 * (`executorCodingSessionsAllowed`), so that is the only person an owner key
 * is derived for.
 */

export const EXECUTOR_CODING_SESSION_CLOSE_TTL_MS = 24 * 60 * 60 * 1_000

type CloseEntry = {
  ownerKey: string
  reason: ExecutorCodingSessionCloseReason
  requestedByUserId: string | null
  sessionId?: string
}

/** A second open request for the same owner (or session) is dropped by the table's partial unique indexes. */
const writeCloseRequests = async (
  tx: Prisma.TransactionClient,
  executorId: string,
  entries: readonly CloseEntry[],
): Promise<void> => {
  if (entries.length === 0) return
  await tx.executorCodingSessionCloseRequest.createMany({
    data: entries.map((entry) => ({
      executorId,
      ownerKey: entry.ownerKey,
      reason: entry.reason,
      requestedByUserId: entry.requestedByUserId,
      sessionId: entry.sessionId ?? null,
    })),
    skipDuplicates: true,
  })
}

/**
 * Whether the machine can hold coding sessions at all: a revision of it ever
 * offered the bridge, or its last report lists the bridge. A machine with
 * neither has no bridge a close could reach, and a request would only ride
 * every heartbeat for its whole day.
 */
const executorMayHoldCodingSessions = async (
  tx: Prisma.TransactionClient,
  executorId: string,
  localMcp: unknown,
): Promise<boolean> => {
  const report = ExecutorLocalMcpReportSchema.safeParse(localMcp)
  if (report.success && report.data.some((status) => status.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)) {
    return true
  }
  const revisions = await tx.executorCapabilityRevision.findMany({
    where: { executorId },
    select: { descriptor: true },
  })
  return revisions.some((revision) => reviewedCodingSessionsServer(revision.descriptor) !== null)
}

/**
 * Close these owners' sessions, each for its own reason. An owner who cannot
 * have driven the bridge — anyone on a shared executor, anyone but its pairing
 * owner on a private one — has none, and gets no request; nor does anyone on
 * a machine that never offered the bridge.
 */
export const requestExecutorCodingSessionClosesInTransaction = async (
  tx: Prisma.TransactionClient,
  executorId: string,
  closes: ReadonlyArray<{
    owner: ExecutorCodingSessionOwner
    reason: ExecutorCodingSessionCloseReason
    requestedByUserId: string | null
  }>,
): Promise<void> => {
  if (closes.length === 0) return
  const executor = await tx.executor.findUnique({
    where: { id: executorId },
    select: { localMcp: true, pairingOwnerUserId: true, scopeKind: true },
  })
  if (!executor) return
  // System withdrawal must still stop the original namespace after its human loses admission.
  const allowed = closes.filter((close) => executor.scopeKind === 'private'
    && executor.pairingOwnerUserId === close.owner.actorUserId)
  if (allowed.length === 0 || !await executorMayHoldCodingSessions(tx, executorId, executor.localMcp)) return
  await writeCloseRequests(tx, executorId, allowed.map((close) => ({
    ownerKey: executorCodingSessionOwnerKey(executorId, close.owner),
    reason: close.reason,
    requestedByUserId: close.requestedByUserId,
  })))
}

/**
 * Close named sessions of one owner: one ticket's work under a standing
 * policy, whose sessions the platform closes by id when the ticket leaves its
 * flow, the trigger changes, the policy is suspended or ends, or a limit is
 * hit (docs/standards/ticket-work.md → "Teardown, limits and session closes
 * are the platform's"). The owner key carries the ticket's context, so no
 * other session of the author's is named. The same rules as every close: only
 * the pairing owner of a private machine can have driven the bridge, and a
 * machine that never offered it gets nothing.
 */
export const requestExecutorCodingSessionCloseForSessionsInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    executorId: string
    owner: ExecutorCodingSessionOwner
    reason: ExecutorCodingSessionCloseReason
    requestedByUserId: string | null
    sessionIds: readonly string[]
  },
): Promise<void> => {
  if (input.sessionIds.length === 0) return
  const executor = await tx.executor.findUnique({
    where: { id: input.executorId },
    select: { localMcp: true, pairingOwnerUserId: true, scopeKind: true },
  })
  if (!executor || executor.scopeKind !== 'private' || executor.pairingOwnerUserId !== input.owner.actorUserId) return
  if (!await executorMayHoldCodingSessions(tx, input.executorId, executor.localMcp)) return
  const ownerKey = executorCodingSessionOwnerKey(input.executorId, input.owner)
  await writeCloseRequests(tx, input.executorId, [...new Set(input.sessionIds)].map((sessionId) => ({
    ownerKey, reason: input.reason, requestedByUserId: input.requestedByUserId, sessionId,
  })))
}

export { reportedExecutorCodingSessions } from '@nessie/db'

/**
 * The agents a person could own sessions for on this machine: those they ever
 * bound the local-apps pair for here. A consumed candidate is a binding's
 * durable provenance and is never swept, so the list does not shrink as runs
 * end. Only the pairing owner of a private executor can ever have driven the
 * bridge, which is the only person a caller should ask about.
 */
export const executorCodingSessionOwnerAgentIds = async (
  client: Prisma.TransactionClient | Pick<PrismaClient, 'executorAvailabilityCandidate'>,
  executorId: string,
  actorUserId: string,
): Promise<string[]> => (await client.executorAvailabilityCandidate.findMany({
  where: { actorUserId, consumedAt: { not: null }, executorId, operationKeys: { has: 'mcp.call' } },
  distinct: ['agentId'],
  select: { agentId: true },
})).map((candidate) => candidate.agentId)

/**
 * Close the coding sessions a withdrawal reaches: one agent's (its access to
 * the machine), the pairing owner's (their place on its roster), or every
 * session on the machine (it was paused or revoked). The agents are those the
 * owner ever bound the local-apps pair for here; a machine-wide close also
 * names every owner its last report listed, which covers a session whose
 * binding went with its run. A machine that never offered the bridge gets
 * none.
 */
export const closeExecutorCodingSessionsInTransaction = async (
  tx: Prisma.TransactionClient,
  input: {
    executorId: string
    reason: ExecutorCodingSessionCloseReason
    requestedByUserId: string | null
    only?: { agentId: string } | { actorUserId: string }
  },
): Promise<void> => {
  const executor = await tx.executor.findUnique({
    where: { id: input.executorId },
    select: { localMcp: true, pairingOwnerUserId: true, scopeKind: true, organizationId: true,
      organization: { select: { externalOrgId: true } } },
  })
  if (!executor || executor.scopeKind !== 'private') return
  const actorUserId = executor.pairingOwnerUserId
  if (input.only && 'actorUserId' in input.only && input.only.actorUserId !== actorUserId) return
  if (!await executorMayHoldCodingSessions(tx, input.executorId, executor.localMcp)) return
  const agentIds = input.only && 'agentId' in input.only
    ? [input.only.agentId]
    : await executorCodingSessionOwnerAgentIds(tx, input.executorId, actorUserId)
  const ownerKeys = new Set(agentIds.map((agentId) => (
    executorCodingSessionOwnerKey(input.executorId, { actorUserId, agentId })
  )))
  const reported = reportedExecutorCodingSessions(executor.localMcp)
  if (!input.only || 'actorUserId' in input.only) {
    for (const session of reported) ownerKeys.add(session.ownerKey)
  } else if (executor.organization.externalOrgId === null) {
    const runningKeys = new Set(reported.filter(session => session.status !== 'closed')
      .map(session => session.ownerKey))
    const ticketKeys = await localTicketSessionKeysForWithdrawal(tx, { executorId: input.executorId,
      organizationId: executor.organizationId, actorUserId, agentId: input.only.agentId }, runningKeys)
    for (const key of ticketKeys) ownerKeys.add(key)
  }
  if (input.reason === 'access_revoked') {
    // A previous pause or lease close may expire or be withdrawn. Keep its history and start the
    // revocation's own observation window so an older report cannot acknowledge this withdrawal.
    await tx.executorCodingSessionCloseRequest.updateMany({
      where: { executorId: input.executorId, ownerKey: { in: [...ownerKeys] }, sessionId: null,
        resolvedAt: null, reason: { not: 'access_revoked' } },
      data: { resolvedAt: new Date() },
    })
  }
  await writeCloseRequests(tx, input.executorId, [...ownerKeys].map((ownerKey) => ({
    ownerKey, reason: input.reason, requestedByUserId: input.requestedByUserId,
  })))
}

/**
 * A new lease for an owner withdraws that owner's open request for an ended
 * lease — the one the lease it replaces asked for a moment ago: the person may
 * drive those sessions again, and a close still waiting for a heartbeat would
 * end what their new run starts. Nothing else is withdrawn: a revoked access
 * or a paused or revoked machine ended the authority those sessions ran
 * under, and a person's Close on one session stands.
 */
export const withdrawExecutorCodingSessionClosesInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { executorId: string; now: Date; owner: ExecutorCodingSessionOwner },
): Promise<void> => {
  await tx.executorCodingSessionCloseRequest.updateMany({
    where: {
      executorId: input.executorId,
      ownerKey: executorCodingSessionOwnerKey(input.executorId, input.owner),
      reason: 'lease_ended',
      resolvedAt: null,
      sessionId: null,
    },
    data: { resolvedAt: input.now },
  })
}

/**
 * A person's Close on one session, from the executor page. Only the person
 * who paired a private machine may ask — every session on it acts as them,
 * and a shared machine runs none (`executorCodingSessionsAllowed`) — and
 * only for a session its last report lists under that owner key, so no
 * request names a session that is not there. Asking again while one is open
 * adds nothing (the per-session partial unique index) and answers the same;
 * a new lease never withdraws it. Anyone who may not manage the machine is
 * told it does not exist, as every other management call tells them.
 */
export const requestExecutorCodingSessionClose = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { executorId: string; ownerKey: string; sessionId: string },
): Promise<{ created: boolean }> => {
  const actorUserId = requireHumanActor(actorContext)
  const managed = actorUserId ? await getExecutorForManagement(prisma, actorContext, input.executorId) : null
  if (!managed || !actorUserId) throw new ExecutorError(EXECUTOR_ERROR_CODES.NOT_FOUND, 'Executor not found.')
  const receipt = await prepareExecutorPrivateSessionOwner(prisma, actorContext, input.executorId)
  return prisma.$transaction(async (tx) => {
    const executor = await tx.executor.findUniqueOrThrow({
      where: { id: input.executorId },
      select: { localMcp: true, organizationId: true, pairingOwnerUserId: true, scopeKind: true },
    })
    const original = await consumeExecutorPrivateSessionOwner(tx, actorContext, input.executorId, receipt)
    if (!original || !executorCodingSessionsAllowed(executor, actorUserId,
      { actor: actorContext, receipt, executorId: input.executorId })) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.CODING_SESSIONS_OWNER_ONLY,
        executor.scopeKind === 'private'
          ? 'Coding sessions on this machine act as the person who paired it, so only they can close one.'
          : 'Coding sessions run only on a private executor, as the person who paired it; this executor is shared.',
      )
    }
    if (!(await requireHostSession(tx, actorContext, input)).canInteract) {
      throw new ExecutorError(EXECUTOR_ERROR_CODES.CODING_SESSIONS_OWNER_ONLY, 'Original session ownership is unavailable.')
    }
    const listed = reportedExecutorCodingSessions(executor.localMcp).some((session) => (
      session.ownerKey !== EXISTING_CODING_SESSION_OWNER_KEY
      && session.status !== 'closed' && session.sessionId === input.sessionId && session.ownerKey === input.ownerKey
    ))
    if (!listed) {
      throw new ExecutorError(
        EXECUTOR_ERROR_CODES.CODING_SESSION_NOT_FOUND,
        'That coding session is no longer open on this machine.',
      )
    }
    const written = await tx.executorCodingSessionCloseRequest.createMany({
      data: [{
        executorId: input.executorId, ownerKey: input.ownerKey, reason: 'person',
        requestedByUserId: actorUserId, sessionId: input.sessionId,
      }],
      skipDuplicates: true,
    })
    if (written.count > 0) {
      await writeAuditEntryInTransaction(tx, {
        action: 'executor.coding_session.close_requested',
        actorId: actorUserId,
        actorType: 'user',
        metadata: { executorId: input.executorId, reason: 'person' },
        organizationId: executor.organizationId,
        outcome: 'success',
        requestId: actorContext.actionContext.requestId,
        resourceId: input.sessionId,
        resourceType: 'executor_coding_session',
      })
    }
    return { created: written.count > 0 }
  })
}

type OpenRequest = { createdAt: Date; ownerKey: string; sessionId: string | null; reason: string;
  lastObservedOpenAt: Date | null }

/**
 * Withdrawal needs a fresh observation of the managed namespace. A complete signed
 * paged inventory can supply that observation while the heartbeat sample stays capped.
 */
const reportShowsDone = (report: ExecutorLocalMcpReport | undefined, request: OpenRequest,
  envelopeAt: Date, inventoryProof: Date | null, commandBoundary: number): boolean => {
  const bridge = report?.find(status => status.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  const boundary = Math.max(+request.createdAt, commandBoundary, Number(request.lastObservedOpenAt))
  if (bridge?.available && bridge.codingSessions && new Date(bridge.observedAt) <= envelopeAt
    && +new Date(bridge.observedAt) - EXECUTOR_HEARTBEAT_FRESHNESS_MS > boundary
    && bridge.codingSessions.length < EXECUTOR_CODING_SESSION_REPORT_MAXIMUM
    && !bridge.codingSessions.some(session => session.status !== 'closed' && session.ownerKey === request.ownerKey
      && (request.sessionId === null || session.sessionId === request.sessionId))) return true
  if (request.reason !== 'access_revoked') return report !== undefined && !bridge
  return request.ownerKey !== EXISTING_CODING_SESSION_OWNER_KEY && inventoryProof !== null && +inventoryProof > boundary
}

/**
 * Close reasons that wait for the machine however long it takes: work that
 * left an offline machine for another (T5) asks for its sessions there to
 * close when that machine is back, which is usually more than a day later.
 * Such a request resolves only when a report taken after it shows it done.
 */
const WAITS_FOR_THE_MACHINE: ExecutorCodingSessionCloseReason[] = ['machine_reassigned', 'access_revoked', 'ticket_left_flow']

/**
 * The heartbeat's half, inside its transaction: settle what the report it
 * carried shows done and what has waited a day. When the queue exceeds the wire
 * limit, the selected requests move behind those still waiting for an offer.
 */
export const takeExecutorCodingSessionClosesInTransaction = async (
  tx: Prisma.TransactionClient,
  input: { executorId: string; localMcp?: ExecutorLocalMcpReport; now: Date;
    connectionEpoch?: string; observedAt?: Date },
): Promise<Array<{ ownerKey: string; reason: string; sessionId?: string }>> => {
  await tx.executorCodingSessionCloseRequest.updateMany({
    where: {
      createdAt: { lte: new Date(input.now.getTime() - EXECUTOR_CODING_SESSION_CLOSE_TTL_MS) },
      executorId: input.executorId,
      reason: { notIn: WAITS_FOR_THE_MACHINE },
      resolvedAt: null,
    },
    data: { resolvedAt: input.now },
  })
  await reconcilePersistentCodingSourceExpiry(tx, input.executorId, input.now)
  const envelopeAt = input.observedAt ?? input.now
  const bridge = input.localMcp?.find(status => status.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  if (bridge?.codingSessions && new Date(bridge.observedAt) <= envelopeAt) {
    await recordOpenCodingCloseTargets(tx, input.executorId, bridge.codingSessions, new Date(bridge.observedAt))
  }
  const open = await tx.executorCodingSessionCloseRequest.findMany({
    where: { executorId: input.executorId, resolvedAt: null },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { createdAt: true, id: true, ownerKey: true, reason: true, sessionId: true,
      lastOfferedAt: true, confirmingAt: true, lastObservedOpenAt: true },
  })
  const withdrawn = open.filter(request => request.reason === 'access_revoked')
  const inventory = withdrawn.length && input.connectionEpoch
    ? await tx.executorCodingCloseInventory.findUnique({ where: { executorId: input.executorId } }) : null
  const proof = inventory && inventory.connectionEpoch.toString() === input.connectionEpoch
    ? inventory.confirmedAfter : null
  const boundaries = await withdrawalCommandBoundaries(tx, input.executorId, withdrawn)
  const confirmed = (request: typeof open[number], after = 0) => {
    const command = request.reason === 'access_revoked' ? boundaries.get(request.ownerKey) ?? 0 : 0
    return reportShowsDone(input.localMcp, request, envelopeAt, proof, Math.max(after, command))
  }
  const quiet = open.filter(request => {
    if (request.reason === 'ticket_left_flow' && request.sessionId && !bridge) return false
    return confirmed(request)
  })
  // Close delivery runs beside the daemon's heartbeat. Withhold further owner-wide closes
  // before lifting a regrant fence: a fresh bridge scan after this heartbeat is serialized
  // behind earlier close calls, even if their heartbeat responses spent time in transit.
  const done = quiet.filter(request => request.reason !== 'access_revoked'
    || (request.confirmingAt && confirmed(request, +request.confirmingAt)))
  const starting = quiet.filter(request => request.reason === 'access_revoked' && !request.confirmingAt)
  if (starting.length) await tx.executorCodingSessionCloseRequest.updateMany({
    where: { id: { in: starting.map(request => request.id) }, resolvedAt: null, confirmingAt: null },
    data: { confirmingAt: input.now },
  })
  if (done.length) {
    // An acknowledged targeted close can arrive before the first session index
    // row. Use only fresh complete bridge evidence, never a TTL or missing bridge.
    if (bridge?.available && bridge.codingSessions
      && bridge.codingSessions.length < EXECUTOR_CODING_SESSION_REPORT_MAXIMUM) {
      for (const close of done) {
        if (!close.sessionId || close.reason !== 'ticket_left_flow'
          || bridge.codingSessions.some(row => row.sessionId === close.sessionId && row.status !== 'closed')) continue
        const where = { machineId: input.executorId, sessionId: close.sessionId, source: 'native',
          releasedAt: null, withdrawnAt: { lte: close.createdAt } }
        const released = await tx.devTicketWriter.updateMany({ where, data: { releasedAt: input.now } })
        if (released.count) await tx.devSessionSlot.deleteMany({
          where: { executorId: input.executorId, sessionId: close.sessionId },
        })
      }
    }
    await tx.executorCodingSessionCloseRequest.updateMany({
      where: { OR: done.map(({ id, createdAt, reason }) => ({ id, createdAt, reason })), resolvedAt: null },
      data: { resolvedAt: input.now },
    })
  }
  const settled = new Set(quiet.map(request => request.id))
  const remaining = open.filter(request => !settled.has(request.id))
  const priority = (request: typeof open[number]) => +(request.lastOfferedAt ?? request.createdAt)
  const batch = remaining.sort((a, b) => priority(a) - priority(b)).slice(0, EXECUTOR_CODING_SESSION_CLOSE_MAXIMUM)
  if (remaining.length > batch.length || batch.some(request => request.confirmingAt !== null)) {
    const tail = priority(remaining[remaining.length - 1]!)
    await tx.executorCodingSessionCloseRequest.updateMany({ where: { id: { in: batch.map(request => request.id) } },
      data: { lastOfferedAt: new Date(Math.max(+input.now, tail + 1)), confirmingAt: null } })
  }
  return batch.map((request) => ({
    ownerKey: request.ownerKey,
    reason: request.reason,
    ...(request.sessionId ? { sessionId: request.sessionId } : {}),
  }))
}
