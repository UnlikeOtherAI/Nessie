import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import type { DevT3Client } from '@nessie/mcp-manage'
import { devThreadAdmission } from '@nessie/executor-manage'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import { z } from 'zod'
import { type TicketWriter, currentWriter } from './dev-ticket-writer.js'
import { digest, type WorkspaceReader } from './dev-ticket-workspace.js'
import { ticketSpecialistResult } from './dev-ticket-specialists.js'
import { delegationAccessDenied } from './delegation/specialist-authority.js'
import {
  coordinationScope, lockedCoordination, roleOrder, unsealCoordination, validateCoordinator,
  type CoordinationRow, type CoordinationPage,
} from './dev-ticket-coordination.js'

export const engineeringAnswers = z.record(z.string().min(1).max(200), z.string().min(1).max(4000))

export function guidanceBody(role: string | null, result: string, session: CoordinationRow,
  ring: EncryptionKeyRingInput) {
  if (role !== 'tester') return 'Approved ' + role + ' guidance for this ticket. '
    + 'Record it and wait for the remaining acceptance criteria before changing source.\n\n' + result.trim()
  return 'Approved acceptance cases and implementation brief. Use the previously supplied architecture guidance'
    + ' and any design.\n\n' + result.trim() + '\n\n' + z.string().parse(unsealCoordination(ring, session.sealed))
}
type ContributionAuthority = { prisma: PrismaClient; writer: TicketWriter; link: DevThreadLink
  session: CoordinationRow; humanAuthority?: HumanAuthorityAdmission }
type Delivery = ContributionAuthority & { routes: WorkspaceReader; client: DevT3Client; ring: EncryptionKeyRingInput }

async function verifyContribution(deps: ContributionAuthority, item: CoordinationRow) {
  const { prisma, writer, link, session, humanAuthority } = deps
  const work = await validateCoordinator(prisma, session, link)
  const instance = await prisma.mcpServerInstance.findFirstOrThrow({ where: {
    id: writer.intent.instanceId, organizationId: writer.organizationId,
  }, select: { installedBy: true } })
  try {
    return await ticketSpecialistResult(prisma, item, work, link.agentId, humanAuthority, instance.installedBy)
  } catch (error) {
    if (delegationAccessDenied(error) && !writer.pendingTurn) {
      await prisma.devTicketCoordination.updateMany({ where: {
        ...coordinationScope(writer), id: item.id, status: 'ready',
      }, data: { status: 'denied' } })
    }
    throw error
  }
}

/** A revocation which precedes a sweep denies the handoff before it reads the remote writer. */
export async function checkQueuedContribution(deps: ContributionAuthority) {
  const { prisma, writer, session } = deps
  const role = roleOrder(session)[session.position]
  if (!role || session.status !== 'open') return
  const item = await prisma.devTicketCoordination.findFirst({ where: {
    ...coordinationScope(writer), key: 'role:' + role, status: { in: ['ready', 'sending'] },
  } })
  if (item) await verifyContribution(deps, item)
}

const availableWriter = (writer: TicketWriter, page: CoordinationPage) =>
  page.thread.threadId === writer.sessionId && page.thread.projectId === writer.intent.t3ProjectId
  && page.thread.branch === writer.branch && !!page.thread.worktreePath
  && (!writer.worktree || page.thread.worktreePath === writer.worktree)
  && page.thread.runtimeMode === 'approval-required' && !page.thread.archived && !page.thread.settled
  && page.thread.providerInstanceId === writer.intent.provider && page.thread.model === writer.intent.choice.model

/** Only the next approved item can claim the existing writer turn slot. */
export async function deliverTicketCoordination(input: Delivery) {
  const { prisma, writer, link, session, routes, client, ring } = input
  if (!link.threadId || session.status !== 'open') return
  const scope = coordinationScope(writer)
  const items = await prisma.devTicketCoordination.findMany({ where: { ...scope,
    kind: { in: ['specialist', 'question', 'instruction'] }, status: { notIn: ['delivered', 'closed', 'stopped'] },
  }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] })
  const byKey = new Map(items.map(item => [item.key, item]))
  const remaining = roleOrder(session)[session.position]
  const next = remaining ? byKey.get('role:' + remaining) : items.find(item => item.kind === 'instruction')
  const item = writer.pendingTurn ? items.find(row => row.id === writer.pendingTurn)
    : items.find(row => row.kind === 'question' && row.status === 'ready') ?? next
  if (!item || !['ready', 'sending'].includes(item.status)) return
  const answer = item.kind === 'question'
  if (!answer && items.some(row => row.kind === 'question' && row.requestId
    && row.runId === writer.lastRunId && ['open', 'human', 'ready', 'sending'].includes(row.status))) return
  const page = await client.read(link.threadId, { limit: 1 }, 50)
  if (!availableWriter(writer, page)) return
  if (!writer.pendingTurn && (page.thread.latestRunId ?? null) !== writer.lastRunId) return
  if (!answer && !writer.pendingTurn && (page.thread.activeRunId || page.thread.pendingRequestCount)) return
  if (answer && (!item.requestId || item.verdict !== 'engineering' || item.runId !== writer.lastRunId)) return
  const requestId = item.requestId
  const noLongerPending = answer && !!page.thread.pendingQuestionRequestIds
    && !page.thread.pendingQuestionRequestIds.includes(requestId!)
  if (answer && !noLongerPending && page.thread.activeRunId !== item.runId) return

  const content = async () => {
    if (answer) return engineeringAnswers.parse(unsealCoordination(ring, item.sealed))
    if (item.kind === 'instruction') {
      const message = z.string().parse(unsealCoordination(ring, item.sealed))
      if (digest(message) !== item.verdict) throw new Error('The queued instruction changed.')
      return message
    }
    const { record } = await verifyContribution(input, item)
    if (record.status !== 'completed' || !record.resultText) throw new Error('Specialist contribution is not ready.')
    return guidanceBody(item.verdict, record.resultText, session, ring)
  }
  const body = await content()
  if (typeof body === 'string' && body.length > 20_000) throw new Error('Shorten the approved coding brief.')
  const hash = digest([item.key, body])
  if (item.digest && item.digest !== hash) throw new Error('The approved coding payload changed.')
  const now = new Date()
  const until = new Date(now.getTime() + 45_000)
  const claimed = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${link.environmentId}::uuid FOR UPDATE`
    const env = await tx.devEnvironment.findFirstOrThrow({ where: { id: link.environmentId,
      organizationId: writer.organizationId, teamId: writer.teamId } })
    const reason = await devThreadAdmission(tx, ring, env, link.taskId, null, { id: link.id, active: true })
    if (reason) return false
    await lockedCoordination(tx, writer, link, routes)
    if (!await tx.devTicketCoordination.updateMany({ where: { ...scope, id: item.id,
      status: { in: ['ready', 'sending'] }, AND: [
        { OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
        { OR: [{ digest: null }, { digest: hash }] },
      ],
    }, data: { status: 'sending', digest: hash, leaseUntil: until } }).then(row => row.count)) return false
    if (!await tx.devTicketWriter.updateMany({ where: { id: writer.id, withdrawnAt: null, releasedAt: null,
      lastRunId: writer.lastRunId, OR: [{ pendingTurn: null }, { pendingTurn: item.id, pendingDigest: hash }],
    }, data: { pendingTurn: item.id, pendingDigest: hash } }).then(row => row.count)) {
      throw new Error('Another operation owns the writer turn.')
    }
    return true
  })
  if (!claimed) return
  try {
    await currentWriter(prisma, writer, link, routes)
    if (!await prisma.devTicketCoordination.count({ where: { id: session.id, status: 'open' } })) return
    if (digest([item.key, await content()]) !== hash) throw new Error('The admitted contribution changed.')
    if (!await prisma.devTicketCoordination.count({ where: { id: item.id, status: 'sending', leaseUntil: until } })) return
    const sent = typeof body === 'string'
      ? await client.send(link.threadId, body, link.id + '/' + item.id, 'queue') : null
    if (typeof body !== 'string' && !noLongerPending) await client.answerQuestion(link.threadId, requestId!, body)
    await prisma.$transaction(async tx => {
      const current = await lockedCoordination(tx, writer, link, routes)
      if (!await tx.devTicketCoordination.updateMany({ where: { id: item.id, status: 'sending', leaseUntil: until },
        data: { status: noLongerPending ? 'closed' : 'delivered', sealed: Prisma.DbNull, leaseUntil: null,
          ...(sent ? { runId: sent.runId } : {}) } }).then(row => row.count)) return
      await tx.devTicketWriter.updateMany({ where: { id: writer.id, pendingTurn: item.id, pendingDigest: hash },
        data: { pendingTurn: null, pendingDigest: null,
          ...(sent ? { lastRunId: sent.runId, observed: Prisma.DbNull } : {}) } })
      if (sent) {
        await tx.devTicketTurn.create({ data: { writerId: writer.id, requestKey: item.id,
          digest: hash, runId: sent.runId, receipt: sent } })
        await tx.devThreadLink.update({ where: { id: link.id }, data: {
          turnKey: item.id, state: 'starting', pauseAttemptAt: null, pauseDeliveredAt: null,
        } })
      }
      if (item.kind === 'specialist') await tx.devTicketCoordination.update({ where: { id: current.id },
        data: { position: current.position + 1, ...(item.verdict === 'tester' ? { sealed: Prisma.DbNull } : {}) } })
    })
  } finally {
    await prisma.devTicketCoordination.updateMany({ where: { id: item.id, status: 'sending', leaseUntil: until },
      data: { leaseUntil: null } })
  }
}
