import { Prisma, type DevThreadLink, type DevTicketCoordination, type PrismaClient } from '@prisma/client'
import { DelegationReadDenied } from './delegation/records.js'
import { activeTicketTurn, waitingTicketTurn, type DevT3Client, type ticketTimeline } from '@nessie/mcp-manage'
import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { updateApprovalCardsStatus } from '@nessie/team-admin'
import {
  AT_REST_SECRET_PURPOSE, decryptWithKeyRing, encryptWithKeyRing, toEncryptionKeyRing, type EncryptionKeyRingInput,
} from '@nessie/runtime'
import { currentWriter, finishedBehindQueue, type TicketWriter } from './dev-ticket-writer.js'
import { digest, type WorkspaceReader } from './dev-ticket-workspace.js'

export type CoordinationDb = PrismaClient | Prisma.TransactionClient
export type CoordinationScope = ReturnType<typeof coordinationScope>
export type CoordinationRow = DevTicketCoordination
export type CoordinationPage = Awaited<ReturnType<DevT3Client['read']>>

export const specialistRoles = ['design', 'architect', 'tester', 'researcher'] as const
export type SpecialistRole = typeof specialistRoles[number]
export const roleOrder = (session: CoordinationRow): readonly SpecialistRole[] =>
  session.kind === 'questions' ? [] : session.verdict === 'ui' ? ['design', 'architect', 'tester'] : ['architect', 'tester']

type Assignment = Pick<TicketWriter, 'teamId' | 'workId' | 'projectId' | 'organizationId' | 'generation'>

export const coordinationAssignment = (writer: Assignment) => ({
  workId: writer.workId, teamId: writer.teamId, projectId: writer.projectId,
  organizationId: writer.organizationId, generation: writer.generation,
})

export const coordinationScope = (writer: Assignment & { id: string }) => ({
  ...coordinationAssignment(writer), writerId: writer.id,
})

export async function readTicketSpecialistSources(db: CoordinationDb, writer: Assignment,
  ids: string[], readByCoordinator = false) {
  if (!ids.length) return []
  const sources = await db.devTicketCoordination.findMany({
    where: { ...coordinationAssignment(writer), kind: 'specialist', delegationId: { in: ids },
      ...(readByCoordinator ? { readAt: { not: null } } : {}) },
  })
  if (sources.length !== ids.length) throw new DelegationReadDenied('The declared specialist sources were not read in this assignment.')
  return sources
}

export const coordinationSession = (db: CoordinationDb, writer: TicketWriter) =>
  db.devTicketCoordination.findFirst({ where: { ...coordinationScope(writer), key: 'session',
    kind: { in: ['session', 'questions'] } } })

/** A question queue owns no specialist brief and never changes how ordinary turns are sent or disclosed. */
export async function ensureQuestionQueue(db: PrismaClient, writer: TicketWriter, link: DevThreadLink,
  routes: WorkspaceReader) {
  return db.$transaction(async tx => {
    await currentWriter(tx, writer, link, routes, true)
    await tx.devTicketCoordination.createMany({ skipDuplicates: true, data: {
      ...coordinationScope(writer), coordinatorRunId: link.runId, key: 'session', kind: 'questions', status: 'open',
    } })
    return lockedCoordination(tx, writer, link, routes)
  })
}

export const sealCoordination = (ring: EncryptionKeyRingInput, value: unknown) =>
  encryptWithKeyRing(toEncryptionKeyRing(ring), AT_REST_SECRET_PURPOSE.executorCommand, JSON.stringify(value))

export const unsealCoordination = (ring: EncryptionKeyRingInput, value: unknown): unknown => JSON.parse(
  decryptWithKeyRing(toEncryptionKeyRing(ring), AT_REST_SECRET_PURPOSE.executorCommand,
    value as ReturnType<typeof sealCoordination>).plaintext)

export async function registerCoordination(tx: Prisma.TransactionClient, scope: CoordinationScope,
  runId: string, kind: 'ui' | 'backend', ring: EncryptionKeyRingInput, brief: string, lineage: Prisma.InputJsonObject) {
  await tx.devTicketCoordination.createMany({ skipDuplicates: true, data: {
    ...scope, coordinatorRunId: runId, key: 'session', kind: 'session', verdict: kind,
    status: 'open', sealed: sealCoordination(ring, brief), lineage,
  } })
  if (!await tx.devTicketCoordination.count({ where: { ...scope, key: 'session' } })) {
    throw new Error('Coordination already belongs to a different writer for this assignment.')
  }
}

export async function lockedCoordination(tx: Prisma.TransactionClient, writer: TicketWriter,
  link: DevThreadLink, routes: WorkspaceReader) {
  await currentWriter(tx, writer, link, routes, true)
  const session = await coordinationSession(tx, writer)
  if (!session || session.status !== 'open') throw new Error('The ticket coordination is stopped or unavailable.')
  return session
}

export async function validateCoordinator(db: CoordinationDb, session: CoordinationRow, link: DevThreadLink,
  runId?: string) {
  const work = await db.agentTicketWork.findFirstOrThrow({ where: {
    id: session.workId, projectId: session.projectId, organizationId: session.organizationId,
    agentId: link.agentId, taskId: link.taskId, status: 'active', endedAt: null,
  }, select: { threadId: true, triggerId: true, ownerOrigin: true, startedByUserId: true,
    task: { select: { ownerUserId: true, detail: true, purpose: true } },
    thread: { select: { channelId: true, channel: { select: { systemChannelType: true } } } },
  } })
  if (session.coordinatorRunId !== link.runId || !await db.run.count({ where: {
    id: session.coordinatorRunId, ticketWorkId: session.workId, agentId: link.agentId,
    threadId: work.threadId, triggerId: work.triggerId,
  } })) throw new Error('The coordinator assignment changed.')
  if (runId && !await db.run.count({ where: {
    id: runId, agentId: link.agentId, ticketWorkId: session.workId, status: 'running',
    threadId: work.threadId, cancelRequestedAt: null,
  } })) throw new Error('Only the assigned ticket coordinator may steer this session.')
  return work
}

export const childNoticePrefix = 'child-approval:'

// A closed item cannot be acknowledged. End every pending copy, including
// notices issued to a previous ticket owner. Preserve decisions already made.
export async function endCoordinationItems(tx: Prisma.TransactionClient,
  where: Prisma.DevTicketCoordinationWhereInput & { writerId: string },
  data: Prisma.DevTicketCoordinationUpdateManyMutationInput & { status: 'closed' | 'stopped' }) {
  const ended = await tx.devTicketCoordination.updateManyAndReturn({ where, data,
    select: { id: true, kind: true, approvalId: true, organizationId: true, teamId: true, projectId: true } })
  for (const row of ended) {
    if (row.kind !== 'question' || !row.approvalId) continue
    const expired = await tx.approvalRequest.updateManyAndReturn({ where: {
      organizationId: row.organizationId, teamId: row.teamId, projectId: row.projectId,
      action: APPROVAL_ACTIONS.ticketCodingDecision, status: 'pending',
      context: { path: ['itemId'], equals: row.id },
      AND: [{ context: { path: ['sessionId'], equals: where.writerId } }],
    }, data: { status: 'expired' }, select: { id: true } })
    for (const card of expired) {
      await updateApprovalCardsStatus(tx, { approvalId: card.id, status: 'cancelled' })
    }
  }
}

export function endSupersededNotices(tx: Prisma.TransactionClient, writer: TicketWriter) {
  // Another turn may have started before we polled the recorded one.
  return endCoordinationItems(tx, {
    ...coordinationScope(writer), kind: 'question', status: 'human',
  }, { status: 'closed' })
}

type ObservedPage = Awaited<ReturnType<typeof ticketTimeline>>

// Record structural requests independently of any question classification or answer.
export function protectedRequests(writer: TicketWriter, session: CoordinationRow, page: ObservedPage,
  childApproval: boolean) {
  const rows: Prisma.DevTicketCoordinationCreateManyInput[] = []
  const base = { ...coordinationScope(writer), coordinatorRunId: session.coordinatorRunId }
  const runId = writer.lastRunId
  if (!runId) return rows
  if (childApproval) rows.push({ ...base, runId, key: childNoticePrefix + digest([writer.sessionId, runId]),
    kind: 'question', status: 'human', verdict: 'approval' })
  if (waitingTicketTurn(page, runId) && page.thread.pendingRequestCount) {
    for (const item of page.items) {
      if (item.runId !== runId || !['pending', 'waiting'].includes(item.status)) continue
      const verdict = item.type === 'secret_request' ? 'secret' : item.type === 'approval_request' ? 'approval' : null
      if (verdict) rows.push({ ...base, runId, key: 'protected:' + item.itemId,
        kind: 'question', status: 'human', verdict })
    }
  }
  return rows
}

/** Commit classified scope/spend/unknown questions to human status independently of agent wakes. */
export async function routeHumanQuestions(
  tx: Prisma.TransactionClient,
  writer: TicketWriter,
  pending: readonly string[],
): Promise<boolean> {
  if (!writer.lastRunId || !pending.length) return false
  const moved = await tx.devTicketCoordination.updateMany({
    where: {
      ...coordinationScope(writer), runId: writer.lastRunId, kind: 'question',
      status: { in: ['classified', 'open'] }, requestId: { in: [...pending] },
      verdict: { in: ['scope', 'spend', 'unknown'] },
    },
    data: { status: 'human' },
  })
  return moved.count > 0
}

export async function recordCoordinationObservations(tx: Prisma.TransactionClient, writer: TicketWriter,
  session: CoordinationRow, page: ObservedPage, pending: string[], terminal?: string,
  options?: { stopWithPending?: boolean; deferredPending?: readonly string[] }) {
  if (session.status !== 'open') return []
  const scope = coordinationScope(writer)
  const base = { ...scope, coordinatorRunId: session.coordinatorRunId }
  const rows: Prisma.DevTicketCoordinationCreateManyInput[] = []
  const runId = writer.lastRunId
  const active = activeTicketTurn(page, runId)
  const awaitingTurn = waitingTicketTurn(page, runId)
  if (runId && page.thread.latestRunId !== runId && !active
    && !(terminal && finishedBehindQueue(writer, page))) return []
  const classifiedKeys: string[] = []
  if (runId && awaitingTurn && pending.length) {
    const where = { ...scope, runId, kind: 'question', status: 'classified', requestId: { in: pending } }
    const eligible = await tx.devTicketCoordination.updateManyAndReturn({
      where: { ...where, verdict: 'engineering', questionDigest: { not: null } },
      data: { status: 'open' }, select: { key: true },
    })
    classifiedKeys.push(...eligible.map(row => row.key))
    // Older workers left uncertain requests open. Route those to a person
    // too, without reclassifying them or consuming a concurrent technical verdict.
    await tx.devTicketCoordination.updateMany({ where: {
      ...where, status: { in: ['classified', 'open'] }, verdict: { in: ['scope', 'spend', 'unknown'] },
    }, data: { status: 'human' } })
    const now = new Date()
    const deferredSet = new Set(options?.deferredPending ?? [])
    const currentRows = await tx.devTicketCoordination.findMany({
      where: { ...scope, runId, kind: 'question', requestId: { in: pending } },
      select: { id: true, requestId: true, status: true, verdict: true, leaseUntil: true },
    })
    const byRequestId = new Map(currentRows.map(row => [row.requestId, row]))
    for (const requestId of pending) {
      const row = byRequestId.get(requestId)
      if (row?.status === 'human') {
        classifiedKeys.push('human-question:' + (row.requestId ?? row.id))
      } else if (deferredSet.has(requestId) || !row
        || (row.status === 'open' && !row.verdict && (!row.leaseUntil || row.leaseUntil <= now))) {
        // Only emit question-pending when this check observed a classification failure
        // or no active classification lease holds the row (prevents concurrent double wakes).
        classifiedKeys.push('question-pending:' + requestId)
      }
    }
  }
  if (terminal && runId) {
    if (options?.stopWithPending) classifiedKeys.push('stop-pending:' + runId)
    else rows.push({ ...base, key: 'turn:' + runId, kind: 'turn', status: terminal, runId })
  }
  if (runId) await endCoordinationItems(tx, {
    ...scope, kind: 'question', requestId: { not: null }, status: { in: ['open', 'classified', 'human', 'ready'] },
    OR: [{ runId: { not: runId } }, { requestId: { notIn: pending } }],
  }, { status: 'closed', sealed: Prisma.DbNull })
  // An empty parent queue or a failed child scan is not evidence of resolution.
  if (runId) await endCoordinationItems(tx, {
    ...scope, kind: 'question', status: 'human', verdict: 'approval', key: { startsWith: childNoticePrefix },
    ...(!terminal ? { runId: { not: runId } } : {}),
  }, { status: 'closed' })
  // A new turn's requests can keep the thread count positive across polls.
  // Only a started replacement rules out the previous turn's notices.
  const empty = page.thread.pendingRequestCount === 0
  const started = runId && (page.thread.activeRunId === runId
    || page.recentRuns?.some(run => run.runId === runId && !!run.startedAt))
  if (empty || started) await endCoordinationItems(tx, {
    ...scope, kind: 'question', requestId: null, status: 'human', key: { startsWith: 'protected:' },
    ...(!empty ? { runId: { not: runId } } : {}),
  }, { status: 'closed' })
  if (!rows.length) return classifiedKeys
  return [...classifiedKeys, ...(await tx.devTicketCoordination.createManyAndReturn({ data: rows, skipDuplicates: true,
    select: { key: true, kind: true } })).filter(row => row.kind === 'turn').map(row => row.key)]
}

export async function stopCoordination(tx: Prisma.TransactionClient, writer: TicketWriter, requestKey: string) {
  await endCoordinationItems(tx, {
    ...coordinationScope(writer), status: { in: ['open', 'classified', 'human', 'ready', 'sending'] },
  }, { status: 'stopped', sealed: Prisma.DbNull })
  await tx.devTicketCoordination.updateMany({ where: {
    ...coordinationScope(writer), kind: 'session', requestId: null,
  }, data: { requestId: requestKey } })
}

/** These rows belong to one reservation, even when the work generation is reused. */
export async function retireCoordination(tx: Prisma.TransactionClient, writerId: string) {
  await endCoordinationItems(tx, { writerId,
    status: { in: ['open', 'classified', 'human', 'ready', 'sending', 'stopped'] },
  }, { status: 'stopped', sealed: Prisma.DbNull, leaseUntil: null, requestId: null })
}
