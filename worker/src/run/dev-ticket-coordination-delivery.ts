import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import {
  ticketTimeline, isTicketAudienceLineage, ticketAudienceLineage, t3TurnBusy, waitingTicketTurn, type DevT3Client,
} from '@nessie/mcp-manage'
import { devThreadAdmission } from '@nessie/executor-manage'
import type { EncryptionKeyRingInput, HumanAuthorityAdmission } from '@nessie/runtime'
import { z } from 'zod'
import { type TicketWriter, currentWriter } from './dev-ticket-writer.js'
import { clearProvenStalePending } from './dev-ticket-stale-pending.js'
import { followThreadConfig } from './dev-ticket-config.js'
import { digest, type WorkspaceReader } from './dev-ticket-workspace.js'
import { DelegationReadDenied } from './delegation/records.js'
import { ticketSpecialistResult } from './dev-ticket-specialists.js'
import { delegationAccessDenied } from './delegation/specialist-authority.js'
import {
  coordinationAssignment, coordinationScope, lockedCoordination, roleOrder, unsealCoordination, validateCoordinator,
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

async function denyContribution(prisma: PrismaClient, writer: TicketWriter, item: CoordinationRow, claim?: Date) {
  await prisma.$transaction(async tx => {
    const denied = await tx.devTicketCoordination.updateMany({ where: { ...coordinationScope(writer),
      id: item.id, status: { in: ['ready', 'sending'] }, ...(claim ? { leaseUntil: claim }
        : { OR: [{ leaseUntil: null }, { leaseUntil: { lte: new Date() } }] }),
    }, data: { status: 'denied', leaseUntil: null, sealed: Prisma.DbNull } })
    if (denied.count) await tx.devTicketWriter.updateMany({ where: { id: writer.id, pendingTurn: item.id },
      data: { pendingTurn: null, pendingDigest: null } })
  })
}

async function verifyContribution(deps: ContributionAuthority, item: CoordinationRow, claim?: Date) {
  const { prisma, writer, link, session, humanAuthority } = deps
  try {
    const lineage = ticketAudienceLineage.safeParse(item.lineage)
    if (!lineage.success || !isTicketAudienceLineage(lineage.data, writer.projectId)
      || item.verdict === 'tester' && !isTicketAudienceLineage(session.lineage, writer.projectId)) {
      throw new DelegationReadDenied('The queued sources cannot be shared with the ticket writer.')
    }
    if (!lineage.data.delegationIds.length && item.kind !== 'specialist') return null
    const work = await validateCoordinator(prisma, session, link)
    const sources = await prisma.devTicketCoordination.findMany({ where: { ...coordinationAssignment(writer),
      kind: 'specialist', delegationId: { in: lineage.data.delegationIds },
    } })
    if (sources.length !== lineage.data.delegationIds.length
      || item.kind === 'specialist' && !sources.some(source => source.id === item.id)) {
      throw new DelegationReadDenied('The queued specialist sources changed.')
    }
    let contribution = null
    for (const source of sources) {
      const verified = await ticketSpecialistResult(prisma, source, work, link.agentId, humanAuthority, true)
      if (source.id === item.id) contribution = verified
    }
    return contribution
  } catch (error) {
    if (delegationAccessDenied(error)) await denyContribution(prisma, writer, item, claim)
    throw error
  }
}

/** Recheck specialist permissions before contacting T3, including derived instructions and answers. */
export async function checkQueuedContribution(deps: ContributionAuthority) {
  const { prisma, writer, session } = deps
  if (session.status !== 'open') return
  const role = roleOrder(session)[session.position]
  const scope = coordinationScope(writer)
  const active = { ...scope, status: { in: ['ready', 'sending'] } }
  const item = writer.pendingTurn
    ? await prisma.devTicketCoordination.findFirst({ where: { ...active, id: writer.pendingTurn } })
    : await prisma.devTicketCoordination.findFirst({ where: { ...active,
      OR: [{ kind: 'question' }, role ? { key: 'role:' + role } : { kind: 'instruction' }],
    }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] })
  if (item && (!item.leaseUntil || item.leaseUntil <= new Date())) await verifyContribution(deps, item)
}

const availableWriter = (writer: TicketWriter, page: CoordinationPage) =>
  page.thread.threadId === writer.sessionId && page.thread.projectId === writer.intent.t3ProjectId
  && page.thread.branch === writer.branch && !!page.thread.worktreePath
  && (!writer.worktree || page.thread.worktreePath === writer.worktree)
  && !page.thread.movedTo && !page.thread.readOnly && !page.thread.archived && !page.thread.settled
  && page.thread.providerInstanceId === writer.intent.provider && page.thread.model === writer.intent.choice.model

/** Only the next approved item can claim the existing writer turn slot. Returns true once T3 was reached cleanly. */
export async function deliverTicketCoordination(input: Delivery): Promise<boolean> {
  const { prisma, writer, link, session, routes, client, ring } = input
  if (!link.threadId || session.status !== 'open') return false
  const scope = coordinationScope(writer)
  const items = await prisma.devTicketCoordination.findMany({ where: { ...scope,
    kind: { in: ['specialist', 'question', 'instruction'] }, status: { notIn: ['delivered', 'closed', 'stopped', 'denied'] },
  }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] })
  const byKey = new Map(items.map(item => [item.key, item]))
  const remaining = roleOrder(session)[session.position]
  const next = remaining ? byKey.get('role:' + remaining) : items.find(item => item.kind === 'instruction')
  const item = writer.pendingTurn ? items.find(row => row.id === writer.pendingTurn)
    : items.find(row => row.kind === 'question' && row.status === 'ready') ?? next
  if (!item || !['ready', 'sending'].includes(item.status)) return false
  const answer = item.kind === 'question'
  if (!answer && items.some(row => row.kind === 'question' && row.requestId
    && row.runId === writer.lastRunId
    && ['open', 'classified', 'human', 'ready', 'sending'].includes(row.status))) return false
  const page = await client.read(link.threadId, { limit: 1 }, 50)
  if (page.thread.providerInstanceId !== writer.intent.provider || page.thread.model !== writer.intent.choice.model) {
    const route = await currentWriter(prisma, writer, link, routes)
    const synced = await followThreadConfig(prisma, writer, link, route, page, ring)
    if (synced.changed) {
      Object.assign(writer, synced.writer)
      Object.assign(link, synced.link)
    }
  }
  if (!availableWriter(writer, page)) return true
  if (!writer.pendingTurn && (answer
    ? !waitingTicketTurn(await ticketTimeline(prisma, link, page), writer.lastRunId)
    : (page.thread.latestRunId ?? null) !== writer.lastRunId)) return true
  const effectiveThread = !answer && !writer.pendingTurn
    ? await clearProvenStalePending(prisma, client, writer, page.thread, page.items)
    : page.thread
  if (!answer && !writer.pendingTurn && t3TurnBusy(effectiveThread)) return true
  if (answer && (!item.requestId || item.verdict !== 'engineering' || !item.questionDigest
    || item.runId !== writer.lastRunId)) return true
  const requestId = item.requestId
  const content = async (claim?: Date) => {
    const contribution = await verifyContribution(input, item, claim)
    if (answer) return engineeringAnswers.parse(unsealCoordination(ring, item.sealed))
    if (item.kind === 'instruction') {
      const message = z.string().parse(unsealCoordination(ring, item.sealed))
      if (digest(message) !== item.verdict) throw new Error('The queued instruction changed.')
      return message
    }
    const record = contribution?.record
    if (record?.status !== 'completed' || !record.resultText) throw new Error('Specialist contribution is not ready.')
    return guidanceBody(item.verdict, record.resultText, session, ring)
  }
  const body = await content()
  if (typeof body === 'string' && body.length > 20_000) throw new Error('Shorten the approved coding brief.')
  const hash = digest([item.key, body])
  if (item.digest && item.digest !== hash) throw new Error('The approved coding payload changed.')
  const now = new Date()
  let until = new Date(now.getTime() + 45_000)
  const claimed = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${link.environmentId}::uuid FOR UPDATE`
    const env = await tx.devEnvironment.findFirstOrThrow({ where: { id: link.environmentId,
      organizationId: writer.organizationId, teamId: writer.teamId } })
    const reason = await devThreadAdmission(tx, ring, env, link.taskId, null, { id: link.id, active: true })
    if (reason) return false
    const pending = await tx.devTicketCoordination.findFirst({ where: { ...scope, id: item.id,
      status: { in: ['ready', 'sending'] }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
    select: { id: true } })
    if (!pending) return false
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
  if (!claimed) return true
  try {
    await currentWriter(prisma, writer, link, routes)
    if (!await prisma.devTicketCoordination.count({ where: { id: session.id, status: 'open' } })) return true
    let noLongerPending = false
    if (answer) {
      const observed = await client.read(link.threadId, { limit: 1 }, 50)
      if (!availableWriter(writer, observed)) return true
      noLongerPending = !observed.thread.pendingRequestCount
        || !waitingTicketTurn(await ticketTimeline(prisma, link, observed), item.runId)
        || !(await client.pendingQuestions(link.threadId)).includes(requestId!)
      if (!noLongerPending) {
        const question = await client.readQuestion(link.threadId, requestId!)
        noLongerPending = digest(question) !== item.questionDigest
      }
    }
    if (!noLongerPending && digest([item.key, await content(until)]) !== hash) {
      throw new Error('The admitted contribution changed.')
    }
    await currentWriter(prisma, writer, link, routes)
    // Renew after the read and lineage checks. The T3 transport itself has a 35-second deadline.
    const now = new Date()
    const renewed = new Date(now.getTime() + 45_000)
    if (!(await prisma.devTicketCoordination.updateMany({ where: { id: item.id, status: 'sending',
      leaseUntil: { equals: until, gt: now },
      ...(answer ? { verdict: 'engineering', questionDigest: item.questionDigest } : {}),
    }, data: { leaseUntil: renewed } })).count) return true
    until = renewed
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
    await prisma.devTicketCoordination.updateMany({ where: { id: item.id, leaseUntil: until },
      data: { leaseUntil: null } })
  }
  return true
}
