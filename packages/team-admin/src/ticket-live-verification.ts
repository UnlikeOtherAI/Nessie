import { Prisma, type PrismaClient } from '@prisma/client'
import { pinnedFetch } from '@nessie/runtime'
import {
  DeliveryShaSchema, LiveVerificationEvalSchema, LiveVerificationProofSchema, LiveVerificationTargetSchema,
  type LiveVerificationFlow, type LiveVerificationProof,
} from '@nessie/schemas'
import { z } from 'zod'

import { executeSandboxTicketEval } from './live-verification-sandbox.js'
import { projectInTeamWhere, projectOwningTeamId } from './project-structure.js'
import { lockTicketForWork } from './ticket-work-lock.js'

const MergeReceiptSchema = z.object({ merge: z.object({ mergeCommit: DeliveryShaSchema }) })
const revisionHeader = 'x-nessie-source-revision'

export const liveVerificationSandboxWhere = (teamId: string, projectId: string, boardId: string) => ({
  id: boardId, projectId, archivedAt: null, managedSourceId: null,
  project: { id: projectId, deletedAt: null, archivedAt: null, AND: [projectInTeamWhere(teamId)] },
}) satisfies Prisma.BoardWhereInput

export const readTicketVerification = async (db: Prisma.TransactionClient, taskId: string) => {
  const ticket = await db.task.findUnique({
    where: { id: taskId }, select: {
      id: true, projectId: true, organizationId: true, status: true, archivedAt: true,
      liveVerificationRequired: true, liveVerificationRevision: true, liveVerification: true,
      project: { select: { liveVerificationRequired: true, liveVerificationTarget: true,
        liveVerificationTargetRevision: true } },
    },
  })
  if (!ticket?.projectId || !ticket.project) return null
  const { project } = ticket
  const required = ticket.liveVerificationRequired || project.liveVerificationRequired
  if (!required) return null
  const target = LiveVerificationTargetSchema.safeParse(project.liveVerificationTarget).data
  const proof = LiveVerificationProofSchema.safeParse(ticket.liveVerification).data
  const current = proof?.projectId === ticket.projectId && proof.evalRevision === ticket.liveVerificationRevision
    && proof.targetRevision === project.liveVerificationTargetRevision
  return {
    ...ticket, projectId: ticket.projectId, target, targetRevision: project.liveVerificationTargetRevision,
    proof: current ? proof : undefined,
  }
}

export const isLiveCompletionDenied = async (db: Prisma.TransactionClient, taskId: string) => {
  const ticket = await readTicketVerification(db, taskId)
  return !!ticket && ticket.status !== 'done' && (!ticket.target || ticket.proof?.state !== 'verified')
}

/** Use the same durable ticket reminder as a recorded merge. The caller holds the ticket lock. */
export async function wakeTicketVerification(tx: Prisma.TransactionClient,
  work: { id: string; agentId: string; threadId: string }, note: string) {
  const data = { dueAt: new Date(), note, createdByRunId: null }
  const pending = await tx.agentReminder.updateMany({ where: { workId: work.id, status: 'pending' }, data })
  if (!pending.count) await tx.agentReminder.create({
    data: { ...data, workId: work.id, threadId: work.threadId, agentId: work.agentId },
  })
}

async function liveWork(db: Prisma.TransactionClient, taskId: string, workId?: string) {
  const work = await db.agentTicketWork.findFirst({
    where: { ...(workId ? { id: workId } : {}), taskId, status: 'active', lastPrState: 'MERGED' },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, agentId: true, threadId: true, projectId: true, deliveryReceipt: true },
  })
  const merge = MergeReceiptSchema.safeParse(work?.deliveryReceipt).data?.merge
  return work && merge ? { ...work, mergedSha: merge.mergeCommit } : null
}

async function fetchVerification(url: URL, request: typeof pinnedFetch) {
  return request(url, {
    headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(8_000),
  })
}

async function readLimitedBody(response: Response) {
  const reader = response.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) return text + decoder.decode()
      bytes += chunk.value.length
      if (bytes > 65_536) throw new Error('Response exceeded 64 KiB')
      text += decoder.decode(chunk.value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}

export type LiveObservedFlow = Omit<LiveVerificationFlow, 'title'>

export async function checkTicketLiveVerification(prisma: PrismaClient, input: {
  taskId: string
  workId?: string
  expectedProjectId?: string
  expectedTeamId?: string
  observations?: LiveObservedFlow[]
  expectedDeployedSha?: string
  observedBy?: string
  validateSource?: (tx: Prisma.TransactionClient) => Promise<void>
  includesMerge?: (deployedSha: string, mergedSha: string) => Promise<boolean>
  assertAuthorized?: (tx: Prisma.TransactionClient) => Promise<boolean>
  transport?: typeof pinnedFetch
}) {
  const ticket = await readTicketVerification(prisma, input.taskId)
  if (!ticket || ticket.archivedAt || ticket.status === 'done'
    || (input.expectedProjectId && input.expectedProjectId !== ticket.projectId)) return 'not_available'
  if (!ticket.target) return 'target_required'
  const work = await liveWork(prisma, ticket.id, input.workId)
  if (!work || work.projectId !== ticket.projectId) return 'merge_required'

  const target = ticket.target
  const teamId = await projectOwningTeamId(prisma, ticket.projectId)
  if (!teamId || (input.expectedTeamId && teamId !== input.expectedTeamId)) return 'not_available'
  const sandbox = target.sandbox
  const sandboxWhere = sandbox && liveVerificationSandboxWhere(teamId, sandbox.projectId, sandbox.boardId)
  if (sandboxWhere && !await prisma.board.count({ where: sandboxWhere })) return 'target_required'

  if (!input.assertAuthorized && ticket.proof?.workId === work.id
    && ['verified', 'failed', 'blocked'].includes(ticket.proof.state)) return ticket.proof.state

  const plan = await prisma.taskEval.findMany({
    where: { taskId: ticket.id, liveVerification: { not: Prisma.DbNull } },
    orderBy: { sequence: 'asc' }, select: { id: true, title: true, liveVerification: true },
  })
  const observations = new Map(input.observations?.map(flow => [flow.evalId, flow]) ?? [])
  if (observations.size !== (input.observations?.length ?? 0)) return 'invalid_evidence'
  if (observations.size && (!input.expectedDeployedSha || ticket.proof?.deployedSha !== input.expectedDeployedSha
    || ticket.proof?.workId !== work.id || !input.assertAuthorized)) return 'invalid_evidence'
  for (const [evalId, flow] of observations) {
    const declaration = LiveVerificationEvalSchema.safeParse(plan.find(row => row.id === evalId)?.liveVerification).data
    if (declaration?.method !== 'observed_flow' || declaration.mutates
      || (flow.outcome === 'blocked' ? !flow.reason || flow.reason !== declaration.possibleBlock : flow.reason)) {
      return 'invalid_evidence'
    }
  }

  const proof: LiveVerificationProof = {
    state: 'awaiting_deployment', projectId: ticket.projectId, workId: work.id,
    targetRevision: ticket.targetRevision, evalRevision: ticket.liveVerificationRevision,
    mergedSha: work.mergedSha, environment: target.url, flows: [],
  }
  const request = input.transport ?? pinnedFetch
  const deployed = await fetchVerification(new URL(target.url + '/api/health'), request).catch(() => undefined)
  await deployed?.body?.cancel().catch(() => undefined)
  const deployedSha = deployed?.ok ? DeliveryShaSchema.safeParse(deployed.headers.get(revisionHeader)).data : undefined

  if (observations.size && deployedSha !== input.expectedDeployedSha) return 'changed'
  const previouslyObserved = deployedSha && ticket.proof?.deployedSha === deployedSha
    && ticket.proof.mergedSha === work.mergedSha && ticket.proof.workId === work.id
  if (deployedSha && (deployedSha === work.mergedSha || previouslyObserved
    || await input.includesMerge?.(deployedSha, work.mergedSha))) {
    proof.deployedSha = deployedSha
    proof.observedAt = new Date().toISOString()
    proof.state = 'awaiting_verification'
    let complete = plan.length > 0
    for (const evalRow of plan) {
      const declaration = LiveVerificationEvalSchema.safeParse(evalRow.liveVerification).data
      if (declaration?.method === 'sandbox_ticket') {
        if (!sandbox) return 'target_required'
        const outcome = await executeSandboxTicketEval(prisma, {
          target, taskId: ticket.id, projectId: ticket.projectId, teamId, evalId: evalRow.id,
          evalRevision: proof.evalRevision, targetRevision: proof.targetRevision, deployedSha,
        })
        proof.flows.push({ evalId: evalRow.id, title: evalRow.title, ...outcome })
        continue
      }
      if (declaration?.method !== 'http_get') {
        const observation = observations.get(evalRow.id)
        if (observation) proof.flows.push({ ...observation, title: evalRow.title })
        else complete = false
        continue
      }
      const url = new URL(declaration.path, target.url)
      const flow = { evalId: evalRow.id, title: evalRow.title, outcome: 'failed' as const }
      if (url.origin !== new URL(target.url).origin) return 'invalid_evidence'
      try {
        const response = await fetchVerification(url, request)
        if (response.headers.get(revisionHeader) !== deployedSha) {
          await response.body?.cancel()
          proof.state = 'awaiting_deployment'
          proof.flows = []
          delete proof.deployedSha
          break
        }
        const body = await readLimitedBody(response)
        if (response.status === declaration.expectedStatus && body.includes(declaration.expectedText)) {
          proof.flows.push({ ...flow, outcome: 'passed', detail: `GET ${url.pathname} returned HTTP ${response.status} and the expected content.` })
        } else {
          proof.flows.push({ ...flow, detail: `GET ${url.pathname} returned HTTP ${response.status} (expected ${declaration.expectedStatus}). Expected content ${body.includes(declaration.expectedText) ? 'was' : 'was not'} present.` })
        }
      } catch {
        proof.flows.push({ ...flow, detail: `GET ${url.pathname} did not return a readable response within the request limits.` })
      }
    }
    if (proof.state === 'awaiting_verification') {
      if (proof.flows.some(flow => flow.outcome === 'failed')) proof.state = 'failed'
      else if (proof.flows.some(flow => flow.outcome === 'blocked')) proof.state = 'blocked'
      else if (complete) proof.state = 'verified'
    }
  }

  return prisma.$transaction(async tx => {
    await lockTicketForWork(tx, ticket.id)
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${ticket.projectId}::uuid FOR SHARE`
    const current = await readTicketVerification(tx, ticket.id)
    const currentWork = await liveWork(tx, ticket.id, work.id)
    if (!current || current.archivedAt || current.status === 'done' || !currentWork
      || current.projectId !== ticket.projectId || current.targetRevision !== proof.targetRevision
      || current.liveVerificationRevision !== proof.evalRevision || currentWork.mergedSha !== proof.mergedSha
      || JSON.stringify(current.liveVerification) !== JSON.stringify(ticket.liveVerification)
      || await projectOwningTeamId(tx, ticket.projectId) !== teamId
      || (sandboxWhere && !await tx.board.count({ where: sandboxWhere }))
      || (input.assertAuthorized && !await input.assertAuthorized(tx))) return 'changed'
    if (proof.state !== 'awaiting_deployment' && current.status !== 'review'
      && !(current.proof?.state === 'failed' && current.proof.workId === work.id)) return 'review_required'

    await input.validateSource?.(tx)
    const note = proof.flows.filter(flow => flow.outcome === 'failed').map(flow => `${flow.title}\n${flow.detail}`).join('\n\n')
    await tx.task.update({ where: { id: ticket.id }, data: {
      liveVerificationRequired: true, liveVerification: proof,
      ...(proof.state === 'failed' ? { status: 'in_progress' } : {}),
    } })
    if (proof.state === 'verified' || proof.state === 'failed' || proof.state === 'blocked') {
      await tx.taskEvent.create({ data: { taskId: ticket.id, eventType: 'live_verification_checked', payload: {
        ...proof, ...(input.observedBy ? { observedBy: input.observedBy } : {}),
      } } })
    }
    if (note) {
      await tx.taskBoardPlacement.deleteMany({ where: { taskId: ticket.id, sourceId: null,
        column: { category: { not: 'in_progress' } } } })
      await tx.taskComment.create({ data: {
        taskId: ticket.id, organizationId: ticket.organizationId, authorAgentId: work.agentId, body: note,
      } })
      if (current.status !== 'in_progress') await tx.taskEvent.create({
        data: { taskId: ticket.id, eventType: 'status_changed',
          payload: { from: current.status, to: 'in_progress', by: 'system', origin: { kind: 'system' } } },
      })
      await wakeTicketVerification(tx, work, note)
    } else if (proof.state === 'verified') {
      await wakeTicketVerification(tx, work, `Live verification passed on ${proof.deployedSha}.`)
    }
    return proof.state
  })
}
