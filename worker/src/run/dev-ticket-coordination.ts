import { Prisma, type DevThreadLink, type DevTicketCoordination, type PrismaClient } from '@prisma/client'
import type { QuestionClassification } from './dev-ticket-question-classifier.js'
import { DelegationReadDenied } from './delegation/records.js'
import type { DevT3Client } from '@nessie/mcp-manage'
import {
  AT_REST_SECRET_PURPOSE, decryptWithKeyRing, encryptWithKeyRing, toEncryptionKeyRing, type EncryptionKeyRingInput,
} from '@nessie/runtime'
import { currentWriter, type TicketWriter } from './dev-ticket-writer.js'
import type { WorkspaceReader } from './dev-ticket-workspace.js'

export type CoordinationDb = PrismaClient | Prisma.TransactionClient
export type CoordinationScope = ReturnType<typeof coordinationScope>
export type CoordinationRow = DevTicketCoordination
export type CoordinationPage = Awaited<ReturnType<DevT3Client['read']>>

export const specialistRoles = ['design', 'architect', 'tester', 'researcher'] as const
export type SpecialistRole = typeof specialistRoles[number]
export const roleOrder = (session: CoordinationRow): readonly SpecialistRole[] =>
  session.verdict === 'ui' ? ['design', 'architect', 'tester'] : ['architect', 'tester']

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
  db.devTicketCoordination.findFirst({ where: { ...coordinationScope(writer), key: 'session', kind: 'session' } })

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

export async function recordCoordinationObservations(tx: Prisma.TransactionClient, writer: TicketWriter,
  session: CoordinationRow, page: CoordinationPage, pending: string[],
  classified: Map<string, QuestionClassification>, terminal?: string) {
  if (session.status !== 'open') return []
  const scope = coordinationScope(writer)
  const base = { ...scope, coordinatorRunId: session.coordinatorRunId }
  const rows: Prisma.DevTicketCoordinationCreateManyInput[] = []
  const runId = writer.lastRunId
  const classifiedKeys: string[] = []
  if (runId && page.thread.activeRunId === runId) {
    for (const requestId of pending) {
      const key = 'question:' + requestId
      const decision = classified.get(requestId)
      const status = decision?.verdict === 'scope' || decision?.verdict === 'spend' ? 'human' : 'open'
      if (decision && (await tx.devTicketCoordination.updateMany({ where: {
        ...scope, key, runId, status: 'open', verdict: null,
      }, data: { ...decision, status } })).count) classifiedKeys.push(key + ':classified')
      rows.push({ ...base, runId, requestId, key, kind: 'question', status, ...decision })
    }
  }
  if (runId && page.thread.pendingRequestCount) {
    for (const item of page.items) {
      if (item.runId !== runId || !['pending', 'waiting'].includes(item.status)) continue
      const verdict = item.type === 'secret_request' ? 'secret' : item.type === 'approval_request' ? 'approval' : null
      if (verdict) rows.push({ ...base, runId, key: 'protected:' + item.itemId,
        kind: 'question', status: 'human', verdict })
    }
  }
  if (terminal && runId) rows.push({ ...base, key: 'turn:' + runId, kind: 'turn', status: terminal, runId })
  if (runId) await tx.devTicketCoordination.updateMany({ where: {
    ...scope, kind: 'question', requestId: { not: null, notIn: pending }, status: { in: ['open', 'human'] },
  }, data: { status: 'closed' } })
  if (page.thread.pendingRequestCount === 0) await tx.devTicketCoordination.updateMany({ where: {
    ...scope, kind: 'question', requestId: null, status: 'human',
  }, data: { status: 'closed' } })
  if (!rows.length) return classifiedKeys
  return [...classifiedKeys, ...(await tx.devTicketCoordination.createManyAndReturn({ data: rows, skipDuplicates: true,
    select: { key: true } })).map(row => row.key)]
}

export async function stopCoordination(tx: Prisma.TransactionClient, writer: TicketWriter, requestKey: string) {
  await tx.devTicketCoordination.updateMany({ where: {
    ...coordinationScope(writer), status: { in: ['open', 'human', 'ready', 'sending'] },
  }, data: { status: 'stopped', sealed: Prisma.DbNull } })
  await tx.devTicketCoordination.updateMany({ where: {
    ...coordinationScope(writer), kind: 'session', requestId: null,
  }, data: { requestId: requestKey } })
}

/** These rows belong to one reservation, even when the work generation is reused. */
export async function retireCoordination(tx: Prisma.TransactionClient, writerId: string) {
  await tx.devTicketCoordination.updateMany({ where: { writerId,
    status: { in: ['open', 'human', 'ready', 'sending', 'stopped'] },
  }, data: { status: 'stopped', sealed: Prisma.DbNull, leaseUntil: null, requestId: null } })
}
