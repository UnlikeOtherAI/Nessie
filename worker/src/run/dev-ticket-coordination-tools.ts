import { decisionCardStates } from './dev-ticket-coordination-notice.js'
import { redactDetectedSecrets } from '@nessie/schemas'
import { type Prisma, type DevThreadLink } from '@prisma/client'
import {
  ticketTimeline, isTicketAudienceLineage, ticketAudienceLineage, t3TurnBusy, waitingTicketTurn, type DevT3Client,
} from '@nessie/mcp-manage'
import { z } from 'zod'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { currentWriter, type TicketWriter } from './dev-ticket-writer.js'
import { clearProvenStalePending } from './dev-ticket-stale-pending.js'
import { digest, verifyChoice, writerSelection, type WorkspaceReader } from './dev-ticket-workspace.js'
import { verifyAccount } from './dev-ticket-placement.js'
import { writerAccountReadings } from './dev-ticket-accounts.js'
import {
  childNoticePrefix, coordinationScope, lockedCoordination, roleOrder, sealCoordination, specialistRoles,
  readTicketSpecialistSources, validateCoordinator, type CoordinationRow,
} from './dev-ticket-coordination.js'
import { requestTicketSpecialist, specialistBriefSourceIds, ticketSpecialistResult } from './dev-ticket-specialists.js'
import { outgoingTicketLineage, specialistSourceIds, writerQuestionScope } from './dev-ticket-audience.js'
import { engineeringAnswers, guidanceBody } from './dev-ticket-coordination-delivery.js'

const sessionId = z.string().uuid()
const publicId = { sessionId }
const itemId = z.string().uuid()
const actions = z.discriminatedUnion('action', [
  z.object({ ...publicId, action: z.literal('status') }).strict(),
  z.object({ ...publicId, action: z.literal('assign'), role: z.enum(specialistRoles), agentId: itemId,
    evidence: z.string().trim().min(1).max(6500), sourceDelegationIds: specialistSourceIds }).strict(),
  z.object({ ...publicId, action: z.literal('result'), itemId }).strict(),
  z.object({ ...publicId, action: z.literal('release'), itemId }).strict(),
  z.object({ ...publicId, action: z.literal('question'), itemId }).strict(),
  z.object({ ...publicId, action: z.literal('escalate'), itemId }).strict(),
  z.object({ ...publicId, action: z.literal('decide'), itemId,
    answers: engineeringAnswers, sourceDelegationIds: specialistSourceIds }).strict(),
  z.object({ ...publicId, action: z.literal('model'), requestKey: itemId, selection: writerSelection,
    reason: z.string().trim().min(1).max(300) }).strict(),
])
const instruction = z.object({ ...publicId, message: z.string().min(1).max(20_000), requestKey: itemId,
  sourceDelegationIds: specialistSourceIds }).strict()

type EngineeringQuestionCheck = {
  kind: string
  requestId: string | null
  runId: string | null
  status: string
  verdict: string | null
  questionDigest: string | null
}

const isEligibleEngineeringQuestion = <T extends EngineeringQuestionCheck>(
  item: T,
  lastRunId: string | null,
): item is T & { requestId: string; runId: string; questionDigest: string } =>
  item.kind === 'question'
  && Boolean(item.requestId)
  && Boolean(lastRunId)
  && item.runId === lastRunId
  && item.status === 'open'
  && item.verdict === 'engineering'
  && Boolean(item.questionDigest)

export async function coordinateTicketThread(ctx: BuiltinToolRuntimeContext, writer: TicketWriter,
  link: DevThreadLink, session: CoordinationRow, routes: WorkspaceReader, client: DevT3Client,
  operation: 'dev_thread_coordinate' | 'dev_thread_send', args: unknown) {
  if (!link.threadId || session.status !== 'open') throw new Error('The ticket coordination is stopped or unavailable.')
  const { prisma, executorCommandEncryptionSecret: ring } = ctx
  if (!ring) throw new Error('Ticket coordination recovery is unavailable.')
  const scope = coordinationScope(writer)
  const work = await validateCoordinator(prisma, session, link, ctx.run.id)
  const base = { ...scope, coordinatorRunId: session.coordinatorRunId }
  const transact = <T>(fn: (tx: Prisma.TransactionClient, current: CoordinationRow) => Promise<T>) =>
    prisma.$transaction(async tx => {
      const current = await lockedCoordination(tx, writer, link, routes)
      await validateCoordinator(tx, current, link, ctx.run.id)
      return fn(tx, current)
    })
  if (operation === 'dev_thread_send') {
    const input = instruction.parse(args)
    if (session.position !== roleOrder(session).length) throw new Error('Finish specialist guidance before sending instructions.')
    const key = 'instruction:' + input.requestKey
    return transact(async tx => {
      const hash = digest(input.message)
      const where = { teamId: scope.teamId, workId: scope.workId, generation: scope.generation,
        writerId: scope.writerId, key }
      const prior = await tx.devTicketCoordination.findUnique({
        where: { teamId_workId_generation_writerId_key: where },
      })
      const current = await tx.devTicketWriter.findUniqueOrThrow({ where: { id: writer.id },
        select: { pendingTurn: true } })
      if (current.pendingTurn && (prior?.id !== current.pendingTurn || prior.verdict !== hash)) {
        throw new Error('The original T3 operation is still being reconciled.')
      }
      if (prior) {
        if (prior.writerId !== writer.id || prior.verdict !== hash
          || digest(ticketAudienceLineage.parse(prior.lineage).delegationIds) !== digest(input.sourceDelegationIds)) {
          throw new Error('The instruction key is already in use.')
        }
        return { itemId: prior.id, status: prior.status }
      }
      await readTicketSpecialistSources(tx, writer, input.sourceDelegationIds, true)
      const lineage = await outgoingTicketLineage({
        prisma: tx, organizationId: scope.organizationId, teamId: scope.teamId,
        projectId: writer.projectId, selfAgentId: ctx.agentId,
      }, ctx.consumedSources, input.sourceDelegationIds)
      const order = await tx.devTicketCoordination.aggregate({ where: { ...scope, kind: 'instruction' },
        _max: { position: true } })
      const row = await tx.devTicketCoordination.create({ data: { ...base, key,
        kind: 'instruction', status: 'ready', position: (order._max.position ?? 0) + 1, lineage,
        verdict: hash, digest: digest([key, input.message]), sealed: sealCoordination(ring, input.message) } })
      return { itemId: row.id, status: row.status }
    })
  }
  const input = actions.parse(args)
  if (input.action === 'status') {
    const select = { id: true, kind: true, status: true, verdict: true, delegationId: true,
      approvalId: true, runId: true, requestId: true, questionDigest: true } as const
    const child = await prisma.devTicketCoordination.findFirst({ where: { ...scope, kind: 'question',
      key: { startsWith: childNoticePrefix }, status: 'human', runId: writer.lastRunId }, select })
    const items = await prisma.devTicketCoordination.findMany({ where: {
      ...scope, kind: { notIn: ['session', 'questions'] }, ...(child ? { id: { not: child.id } } : {}),
    }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: child ? 49 : 50, select })
    if (child) items.unshift(child)
    const pendingHumanIds = new Set(items.filter(
      i => i.kind === 'question' && i.status === 'human' && i.runId === writer.lastRunId,
    ).map(i => i.id))
    const cardTargets = items.filter(i => i.kind === 'question' && (pendingHumanIds.has(i.id) || i.approvalId !== null))
    const cardStates = await decisionCardStates(prisma, writer, cardTargets)
    const delegations = await prisma.agentDelegation.findMany({ where: {
      id: { in: items.flatMap(item => item.delegationId ? [item.delegationId] : []) },
      coordinatorAgentId: ctx.agentId, returnThreadId: work.threadId, organizationId: scope.organizationId,
    }, select: { id: true, status: true } })
    const states = new Map(delegations.map(item => [item.id, item.status]))
    return { coordinatorRunId: session.coordinatorRunId, next: roleOrder(session)[session.position] ?? null,
      items: items.map(({ verdict, delegationId, requestId, questionDigest, ...item }) => {
        const cardState = cardStates.get(item.id)
        const agentCanDecide = isEligibleEngineeringQuestion(
          { ...item, verdict, requestId, questionDigest }, writer.lastRunId,
        )
        return {
          ...item,
          ...(item.kind !== 'instruction' ? { verdict } : {}),
          ...(item.kind === 'question' ? { agentCanDecide } : {}),
          ...(pendingHumanIds.has(item.id) || cardState
            ? { privateCardDelivered: cardState?.delivered ?? false } : {}),
          ...(cardState ? { approvalStatus: cardState.approvalStatus } : {}),
          ...(delegationId ? { delegationStatus: states.get(delegationId) } : {}),
        }
      }) }
  }
  if (session.kind === 'questions' && !['question', 'decide', 'escalate'].includes(input.action)) {
    throw new Error('Specialist operations require a coordinated assignment.')
  }
  if (input.action === 'assign') {
    if (ctx.consumedSources?.hostOutputScopes().length) {
      throw new Error('A specialist brief cannot include the coding session output.')
    }
    const sources = await readTicketSpecialistSources(prisma, writer, input.sourceDelegationIds, true)
    const brief = new Set(input.sourceDelegationIds)
    for (const source of sources) {
      const result = await ticketSpecialistResult(prisma, source, work, ctx.agentId, ctx.humanAuthorityAdmission)
      if (result.record.status !== 'completed') throw new Error('Cite only completed specialist results.')
      for (const id of result.sourceDelegationIds) brief.add(id)
      ctx.consumedSources?.addAll(result.lineage.basis)
      for (const origin of result.lineage.privateSources) ctx.consumedSources?.addPrivateConversationSource(origin)
    }
    return requestTicketSpecialist(ctx, session, work, input.role, input.agentId, input.evidence, fn =>
      transact(async tx => {
        const prior = await tx.devTicketCoordination.findFirst({ where: { ...scope, key: 'role:' + input.role } })
        if (prior?.delegationId) return tx.agentDelegation.findFirstOrThrow({ where: {
          id: prior.delegationId, targetAgentId: input.agentId, coordinatorAgentId: ctx.agentId,
        } })
        await readTicketSpecialistSources(tx, writer, input.sourceDelegationIds, true)
        const assigned = await fn(tx)
        const previous = await tx.devTicketCoordination.findMany({
          where: { ...scope, kind: 'specialist' }, select: { delegationId: true },
        })
        if (await tx.agentDelegation.count({ where: { targetAgentId: input.agentId,
          id: { in: previous.flatMap(row => row.delegationId ? [row.delegationId] : []) },
        } })) throw new Error('Choose a different saved specialist for each role.')
        await tx.devTicketCoordination.create({ data: { ...base, key: 'role:' + input.role, kind: 'specialist',
          status: 'open', verdict: input.role, delegationId: assigned.id,
          position: specialistRoles.indexOf(input.role), lineage: { sourceDelegationIds: [...brief] } } })
        return assigned
      })).then(record => ({ assignmentId: record.id, status: record.status }))
  }
  if (input.action === 'model') {
    const key = 'model:' + input.requestKey
    const hash = digest(input.selection)
    const saved = await transact(tx => tx.devTicketCoordination.findFirst({
      where: { ...scope, key, kind: 'model' }, select: { status: true, verdict: true, digest: true },
    }))
    if (saved) {
      if (saved.digest !== hash) throw new Error('The model request key is already in use.')
      return { status: saved.status, model: saved.verdict, sessionId: writer.id }
    }
    const page = await client.read(link.threadId, { limit: 1 }, 50)
    const effective = await clearProvenStalePending(prisma, client, writer, page.thread, page.items)
    if (writer.pendingTurn || t3TurnBusy(effective)
      || (effective.latestRunId ?? null) !== writer.lastRunId) throw new Error('Wait for the current T3 turn.')
    const route = await currentWriter(prisma, writer, link, routes)
    const selected = await verifyChoice(route, client, {
      environmentId: link.environmentId, t3ProjectId: link.remoteProjectId, selectionReason: input.reason,
    }, input.selection, ring, verifyAccount(route, await writerAccountReadings(ctx, route, writer.taskId, routes)))
    return transact(async tx => {
      if (await tx.devTicketWriter.count({ where: { id: writer.id, pendingTurn: { not: null } } })) {
        throw new Error('Wait for the current T3 turn.')
      }
      const row = await tx.devTicketCoordination.upsert({ where: { teamId_workId_generation_writerId_key: {
        teamId: scope.teamId, workId: scope.workId, generation: scope.generation, writerId: scope.writerId, key,
      } }, create: { ...base, key, kind: 'model', digest: hash,
        status: 'deferred_to_next_launch', verdict: selected.modelSelection.model,
        sealed: sealCoordination(ring, input.selection) }, update: {} })
      if (row.writerId !== writer.id || row.digest !== hash) throw new Error('The model request key is already in use.')
      return { status: row.status, model: row.verdict, sessionId: writer.id }
    })
  }
  const item = await prisma.devTicketCoordination.findFirstOrThrow({ where: { ...scope, id: input.itemId } })
  if (input.action === 'result' || input.action === 'release') {
    if (item.kind !== 'specialist') throw new Error('This is not a specialist contribution.')
    const { record, lineage } = await ticketSpecialistResult(prisma, item, work,
      link.agentId, ctx.humanAuthorityAdmission, input.action === 'release')
    if (input.action === 'result') {
      if (!ctx.consumedSources) throw new Error('Specialist source tracking is unavailable.')
      for (const source of lineage.basis) ctx.consumedSources.add(source)
      for (const source of lineage.privateSources) ctx.consumedSources.addPrivateConversationSource(source)
      if (record.status === 'completed') await transact(tx => tx.devTicketCoordination.updateMany({
        where: { ...scope, id: item.id, readAt: null }, data: { readAt: new Date() },
      }))
      return { status: record.status, result: record.resultText, sourceDelegationId: record.id }
    }
    if (!item.verdict || !roleOrder(session).includes(item.verdict as typeof specialistRoles[number])
      || record.status !== 'completed' || !record.resultText) throw new Error('There is no completed contribution to send.')
    const sourceDelegationIds = specialistBriefSourceIds(item)
    const manifest = { ...lineage, delegationIds: [record.id, ...sourceDelegationIds], sourceDelegationIds }
    if (item.verdict === 'tester') {
      if (!isTicketAudienceLineage(session.lineage, writer.projectId)) {
        throw new Error('The implementation brief cannot be shared with the ticket writer.')
      }
      const brief = ticketAudienceLineage.parse(session.lineage)
      manifest.basis.push(...brief.basis)
      manifest.delegationIds = [...new Set([...manifest.delegationIds, ...brief.delegationIds])]
    }
    const body = guidanceBody(item.verdict, record.resultText, session, ring)
    if (body.length > 20_000) throw new Error('Shorten the approved coding brief.')
    return transact(async tx => {
      await tx.devTicketCoordination.updateMany({ where: { ...scope, id: item.id, status: 'open' },
        data: { status: 'ready', digest: digest([item.key, body]),
          lineage: manifest } })
      return { itemId: item.id }
    })
  }
  if (!isEligibleEngineeringQuestion(item, writer.lastRunId)) {
    throw new Error('This request is not an eligible engineering question.')
  }
  const page = await ticketTimeline(prisma, link, await client.read(link.threadId, { limit: 1 }, 50))
  if (!waitingTicketTurn(page, item.runId) || !page.thread.pendingRequestCount
    || !(await client.pendingQuestions(link.threadId)).includes(item.requestId)) {
    throw new Error('The original question is no longer pending.')
  }
  const question = await client.readQuestion(link.threadId, item.requestId)
  if (digest(question) !== item.questionDigest) throw new Error('The original question changed.')
  if (input.action === 'question') {
    if (!ctx.consumedSources) throw new Error('Ticket writer source tracking is unavailable.')
    ctx.consumedSources.add(writerQuestionScope(item.id))
    return question
  }
  const scopeRead = writerQuestionScope(item.id)
  if (!ctx.consumedSources?.list().some(source =>
    source.scopeType === scopeRead.scopeType && source.scopeId === scopeRead.scopeId)) {
    throw new Error('Read the pending question before deciding or escalating it.')
  }
  if (input.action === 'escalate') {
    return transact(async tx => {
      const updated = await tx.devTicketCoordination.updateMany({ where: { ...scope, id: item.id,
        status: 'open', verdict: 'engineering', questionDigest: item.questionDigest },
      data: { status: 'human', verdict: 'scope' } })
      if (!updated.count) throw new Error('This decision was handled by another turn.')
      return { status: 'human' }
    })
  }
  if (Object.keys(input.answers).length !== question.questions.length
    || question.questions.some(q => !Object.hasOwn(input.answers, q.id) || !input.answers[q.id]?.trim())
    || redactDetectedSecrets(JSON.stringify(input.answers)) !== JSON.stringify(input.answers)) {
    throw new Error('Supply one eligible answer for each question in the pending request.')
  }
  return transact(async tx => {
    await readTicketSpecialistSources(tx, writer, input.sourceDelegationIds, true)
    const lineage = await outgoingTicketLineage({
      prisma: tx, organizationId: scope.organizationId, teamId: scope.teamId,
      projectId: writer.projectId, selfAgentId: ctx.agentId,
    }, ctx.consumedSources, input.sourceDelegationIds, item.id)
    const result = await tx.devTicketCoordination.updateMany({ where: { ...scope, id: item.id,
      status: 'open', verdict: 'engineering', questionDigest: item.questionDigest },
    data: { status: 'ready', digest: digest([item.key, input.answers]),
      lineage, sealed: sealCoordination(ring, input.answers) } })
    if (!result.count) throw new Error('This decision was handled by another turn.')
    return { status: 'ready' }
  })
}
