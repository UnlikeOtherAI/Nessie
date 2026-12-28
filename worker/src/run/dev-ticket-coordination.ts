import { Prisma, type DevThreadLink, type DevTicketCoordination, type PrismaClient } from '@prisma/client'
import { DelegationReadDenied } from './delegation/records.js'
import { activeTicketTurn, type DevT3Client, type ticketTimeline } from '@nessie/mcp-manage'
import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { updateApprovalCardsStatus } from '@nessie/team-admin'
import {
  AT_REST_SECRET_PURPOSE, decryptWithKeyRing, encryptWithKeyRing, toEncryptionKeyRing, type EncryptionKeyRingInput,
} from '@nessie/runtime'
import { currentWriter, type TicketWriter } from './dev-ticket-writer.js'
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

// Close the actionable card in the same transaction as its coordination item.
// A concurrent acknowledgement wins if it has already left pending.
export async function endChildNotices(tx: Prisma.TransactionClient, writerId: string,
  status: 'closed' | 'stopped', keepRun?: string) {
  const ended = await tx.devTicketCoordination.updateManyAndReturn({ where: {
    writerId, kind: 'question', status: 'human', verdict: 'approval', key: { startsWith: childNoticePrefix },
    ...(keepRun ? { runId: { not: keepRun } } : {}),
  }, data: { status }, select: { id: true, approvalId: true, organizationId: true, teamId: true, projectId: true } })
  for (const row of ended) {
    if (!row.approvalId) continue
    const expired = await tx.approvalRequest.updateMany({ where: {
      id: row.approvalId, organizationId: row.organizationId, teamId: row.teamId, projectId: row.projectId,
      action: APPROVAL_ACTIONS.ticketCodingDecision, status: 'pending', context: { path: ['itemId'], equals: row.id },
    }, data: { status: 'expired' } })
    if (expired.count) await updateApprovalCardsStatus(tx, { approvalId: row.approvalId, status: 'cancelled' })
  }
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
  if (activeTicketTurn(page, runId) && page.thread.pendingRequestCount) {
    for (const item of page.items) {
      if (item.runId !== runId || !['pending', 'waiting'].includes(item.status)) continue
      const verdict = item.type === 'secret_request' ? 'secret' : item.type === 'approval_request' ? 'approval' : null
      if (verdict) rows.push({ ...base, runId, key: 'protected:' + item.itemId,
        kind: 'question', status: 'human', verdict })
    }
  }
  return rows
}

export async function recordCoordinationObservations(tx: Prisma.TransactionClient, writer: TicketWriter,
  session: CoordinationRow, page: ObservedPage, pending: string[], terminal?: string) {
  if (session.status !== 'open') return []
  const scope = coordinationScope(writer)
  const base = { ...scope, coordinatorRunId: session.coordinatorRunId }
  const rows: Prisma.DevTicketCoordinationCreateManyInput[] = []
  const runId = writer.lastRunId
  const active = activeTicketTurn(page, runId)
  if (runId && page.thread.latestRunId !== runId && !active
    && !(terminal === 'completed' && page.completedBeforeCancellation === runId)) return []
  const classifiedKeys: string[] = []
  if (runId && active && pending.length) {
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
  }
  if (terminal && runId) rows.push({ ...base, key: 'turn:' + runId, kind: 'turn', status: terminal, runId })
  if (runId) await tx.devTicketCoordination.updateMany({ where: {
    ...scope, kind: 'question', requestId: { not: null }, status: { in: ['open', 'classified', 'human', 'ready'] },
    OR: [{ runId: { not: runId } }, { requestId: { notIn: pending } }],
  }, data: { status: 'closed', sealed: Prisma.DbNull } })
  // An empty parent queue or a failed child scan is not evidence of resolution.
  if (runId) await endChildNotices(tx, writer.id, 'closed', terminal ? undefined : runId)
  if (page.thread.pendingRequestCount === 0) await tx.devTicketCoordination.updateMany({ where: {
    ...scope, kind: 'question', requestId: null, status: 'human', key: { startsWith: 'protected:' },
  }, data: { status: 'closed' } })
  if (!rows.length) return classifiedKeys
  return [...classifiedKeys, ...(await tx.devTicketCoordination.createManyAndReturn({ data: rows, skipDuplicates: true,
    select: { key: true, kind: true } })).filter(row => row.kind === 'turn').map(row => row.key)]
}

export async function stopCoordination(tx: Prisma.TransactionClient, writer: TicketWriter, requestKey: string) {
  await endChildNotices(tx, writer.id, 'stopped')
  await tx.devTicketCoordination.updateMany({ where: {
    ...coordinationScope(writer), status: { in: ['open', 'classified', 'human', 'ready', 'sending'] },
  }, data: { status: 'stopped', sealed: Prisma.DbNull } })
  await tx.devTicketCoordination.updateMany({ where: {
    ...coordinationScope(writer), kind: 'session', requestId: null,
  }, data: { requestId: requestKey } })
}

/** These rows belong to one reservation, even when the work generation is reused. */
export async function retireCoordination(tx: Prisma.TransactionClient, writerId: string) {
  await endChildNotices(tx, writerId, 'stopped')
  await tx.devTicketCoordination.updateMany({ where: { writerId,
    status: { in: ['open', 'classified', 'human', 'ready', 'sending', 'stopped'] },
  }, data: { status: 'stopped', sealed: Prisma.DbNull, leaseUntil: null, requestId: null } })
}
