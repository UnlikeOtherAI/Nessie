import { Prisma, type PrismaClient } from '@prisma/client'
import { pinnedFetch } from '@nessie/runtime'
import {
  DeliveryShaSchema, LiveVerificationEvalSchema,
  type LiveVerificationFlow, type LiveVerificationProof,
} from '@nessie/schemas'
import { z } from 'zod'

import { executeSandboxTicketEval } from './live-verification-sandbox.js'
import { projectOwningTeamId } from './project-structure.js'
import { canRecordLiveVerification } from './ticket-live-verification-authority.js'
import { liveVerificationSandboxWhere, readTicketVerification } from './ticket-live-verification-state.js'
import { lockTicketForWork } from './ticket-work-lock.js'

const MergeReceiptSchema = z.object({ merge: z.object({ mergeCommit: DeliveryShaSchema }) })
const revisionHeader = 'x-nessie-source-revision'

/** Use the same durable ticket reminder as a recorded merge. The caller holds the ticket lock. */
export async function wakeTicketVerification(tx: Prisma.TransactionClient,
  work: { id: string; agentId: string; threadId: string }, note: string) {
  const data = { dueAt: new Date(), note, createdByRunId: null }
  const pending = await tx.agentReminder.updateMany({ where: { workId: work.id, status: 'pending' }, data })
  if (!pending.count) await tx.agentReminder.create({
    data: { ...data, workId: work.id, threadId: work.threadId, agentId: work.agentId },
  })
}

async function deliveryBasis(db: Prisma.TransactionClient,
  ticket: NonNullable<Awaited<ReturnType<typeof readTicketVerification>>>, workId?: string) {
  const work = await db.agentTicketWork.findFirst({
    where: { ...(workId ? { id: workId } : {}), taskId: ticket.id, projectId: ticket.projectId, status: 'active' },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, agentId: true, threadId: true, lastPrState: true, deliveryReceipt: true },
  })
  const merge = work?.lastPrState === 'MERGED' ? MergeReceiptSchema.safeParse(work.deliveryReceipt).data?.merge : undefined
  if (work && merge) return { work, workId: work.id, mergedSha: merge.mergeCommit, mergeAttestationId: undefined }
  const attestation = workId ? undefined : ticket.authority?.merge
  return attestation ? { work, workId: work?.id, mergedSha: attestation.mergedSha, mergeAttestationId: attestation.id } : null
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
  tester?: LiveVerificationProof['tester']
  validateSource?: (tx: Prisma.TransactionClient) => Promise<void>
  includesMerge?: (deployedSha: string, mergedSha: string) => Promise<boolean>
  assertAuthorized?: (tx: Prisma.TransactionClient) => Promise<boolean>
  transport?: typeof pinnedFetch
}) {
  const ticket = await readTicketVerification(prisma, input.taskId)
  if (!ticket || ticket.archivedAt || ticket.status === 'done'
    || (input.expectedProjectId && input.expectedProjectId !== ticket.projectId)) return 'not_available'
  if (!ticket.target) return 'target_required'
  const basis = await deliveryBasis(prisma, ticket, input.workId)
  if (!basis) return 'merge_required'

  const target = ticket.target
  const teamId = await projectOwningTeamId(prisma, ticket.projectId)
  if (!teamId || (input.expectedTeamId && teamId !== input.expectedTeamId)) return 'not_available'
  const tester = input.tester
  if (tester && !await canRecordLiveVerification(prisma, ticket, teamId, tester)) return 'tester_forbidden'
  const sandbox = target.sandbox
  const sandboxWhere = sandbox && liveVerificationSandboxWhere(teamId, sandbox.projectId, sandbox.boardId)
  if (sandboxWhere && !await prisma.board.count({ where: sandboxWhere })) return 'target_required'

  const sameBasis = ticket.proof && ticket.proof.workId === basis.workId
    && ticket.proof.mergeAttestationId === basis.mergeAttestationId && ticket.proof.mergedSha === basis.mergedSha
  if (!input.assertAuthorized && !tester && sameBasis && ticket.proof
    && ['verified', 'failed', 'blocked'].includes(ticket.proof.state)) return ticket.proof.state

  const plan = await prisma.taskEval.findMany({
    where: { taskId: ticket.id, liveVerification: { not: Prisma.DbNull } },
    orderBy: { sequence: 'asc' }, select: { id: true, title: true, liveVerification: true },
  })
  const observations = new Map(input.observations?.map(flow => [flow.evalId, flow]) ?? [])
  if (observations.size !== (input.observations?.length ?? 0)) return 'invalid_evidence'
  if (observations.size && (!tester || !input.expectedDeployedSha || !sameBasis
    || ticket.proof?.deployedSha !== input.expectedDeployedSha)) return 'invalid_evidence'
  for (const [evalId, flow] of observations) {
    const declaration = LiveVerificationEvalSchema.safeParse(plan.find(row => row.id === evalId)?.liveVerification).data
    if (declaration?.method !== 'observed_flow' || declaration.mutates
      || (flow.outcome === 'blocked' ? !flow.reason || flow.reason !== declaration.possibleBlock : flow.reason)) {
      return 'invalid_evidence'
    }
  }

  const proof: LiveVerificationProof = {
    state: 'awaiting_deployment', projectId: ticket.projectId,
    ...(basis.workId ? { workId: basis.workId } : {}),
    ...(basis.mergeAttestationId ? { mergeAttestationId: basis.mergeAttestationId } : {}),
    targetRevision: ticket.targetRevision, evalRevision: ticket.liveVerificationRevision,
    mergedSha: basis.mergedSha, environment: target.url, flows: [],
    ...(tester && observations.size ? { tester } : {}),
  }
  const request = input.transport ?? pinnedFetch
  const deployed = await fetchVerification(new URL(target.url + '/api/health'), request).catch(() => undefined)
  await deployed?.body?.cancel().catch(() => undefined)
  const deployedSha = deployed?.ok ? DeliveryShaSchema.safeParse(deployed.headers.get(revisionHeader)).data : undefined

  if (observations.size && deployedSha !== input.expectedDeployedSha) return 'changed'
  const previouslyObserved = deployedSha && sameBasis && ticket.proof?.deployedSha === deployedSha
  if (deployedSha && (deployedSha === basis.mergedSha || (!basis.mergeAttestationId && (previouslyObserved
    || await input.includesMerge?.(deployedSha, basis.mergedSha))))) {
    if (previouslyObserved && ticket.proof?.state === 'awaiting_verification'
      && !input.assertAuthorized && !tester && ticket.proof.flows.length) return ticket.proof.state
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
    const currentBasis = current && await deliveryBasis(tx, current, input.workId)
    if (!current || current.archivedAt || current.status === 'done' || !currentBasis
      || current.projectId !== ticket.projectId || current.targetRevision !== proof.targetRevision
      || current.liveVerificationRevision !== proof.evalRevision || currentBasis.mergedSha !== proof.mergedSha
      || currentBasis.workId !== proof.workId || currentBasis.mergeAttestationId !== proof.mergeAttestationId
      || JSON.stringify(current.liveVerification) !== JSON.stringify(ticket.liveVerification)
      || await projectOwningTeamId(tx, ticket.projectId) !== teamId
      || (sandboxWhere && !await tx.board.count({ where: sandboxWhere }))
      || (input.assertAuthorized && !await input.assertAuthorized(tx))) return 'changed'
    if (tester && !await canRecordLiveVerification(tx, current, teamId, tester)) return 'tester_forbidden'
    if (proof.state !== 'awaiting_deployment' && current.status !== 'review'
      && !(current.proof?.state === 'failed' && sameBasis)) return 'review_required'

    await input.validateSource?.(tx)
    const note = proof.flows.filter(flow => flow.outcome === 'failed').map(flow => `${flow.title}\n${flow.detail}`).join('\n\n')
    await tx.task.update({ where: { id: ticket.id }, data: {
      liveVerificationRequired: true, liveVerification: proof,
      ...(proof.state === 'failed' ? { status: 'in_progress' } : {}),
    } })
    if (proof.state === 'verified' || proof.state === 'failed' || proof.state === 'blocked') {
      await tx.taskEvent.create({ data: { taskId: ticket.id, eventType: 'live_verification_checked', payload: proof } })
    }
    if (note) {
      await tx.taskBoardPlacement.deleteMany({ where: { taskId: ticket.id, sourceId: null,
        column: { category: { not: 'in_progress' } } } })
      await tx.taskComment.create({ data: {
        taskId: ticket.id, organizationId: ticket.organizationId, body: note,
        ...(tester?.kind === 'agent' ? { authorAgentId: tester.agentId }
          : tester?.kind === 'user' ? { authorUserId: tester.userId }
          : currentBasis.work ? { authorAgentId: currentBasis.work.agentId } : {}),
      } })
      if (current.status !== 'in_progress') await tx.taskEvent.create({
        data: { taskId: ticket.id, eventType: 'status_changed',
          payload: { from: current.status, to: 'in_progress', by: 'system', origin: { kind: 'system' } } },
      })
      if (currentBasis.work) await wakeTicketVerification(tx, currentBasis.work, note)
    } else if (proof.state === 'verified' && currentBasis.work) {
      await wakeTicketVerification(tx, currentBasis.work, `Live verification passed on ${proof.deployedSha}.`)
    }
    return proof.state
  })
}
