import { Prisma, type PrismaClient } from '@prisma/client'
import { pinnedFetch } from '@nessie/runtime'
import {
  LiveVerificationEvalSchema, redactDetectedSecrets,
  type LiveVerificationFlow, type LiveVerificationProof,
} from '@nessie/schemas'

import { executeSandboxTicketEval } from './live-verification-sandbox.js'
import { projectOwningTeamId } from './project-structure.js'
import { canRecordLiveVerification } from './ticket-live-verification-authority.js'
import { hasConnectedDelivery, isLiveVerificationCheckStatus, LIVE_REVISION_HEADER, liveVerificationSandboxWhere,
  probeLiveDeploymentRevision, readLiveDeliveryWork, readTicketVerification } from './ticket-live-verification-state.js'
import { recordTaskEvent } from './task-event-dispatch.js'
import { wakeStandaloneVerification } from './ticket-live-verification-wake.js'
import { lockTicketForWork } from './ticket-work-lock.js'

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
  const { work, sha } = await readLiveDeliveryWork(db, ticket.id, ticket.projectId)
  if (workId && work?.id !== workId) return null
  if (work && sha) return { work: work.status === 'active' ? work : null, workId: work.id, mergedSha: sha, mergeAttestationId: undefined }
  const attestation = workId || await hasConnectedDelivery(db, ticket.id, ticket.projectId)
    ? undefined : ticket.authority?.merge
  return attestation && ticket.target?.forgejoRepository && attestation.pullRequestUrl.toLowerCase().startsWith(
    ticket.target.forgejoRepository.toLowerCase() + '/pulls/',
  ) ? { work: work?.status === 'active' ? work : null, workId: work?.id, mergedSha: attestation.mergedSha, mergeAttestationId: attestation.id } : null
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
  probeOnly?: boolean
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
  if (!isLiveVerificationCheckStatus(ticket)) return 'review_required'
  const sandbox = target.sandbox
  const sandboxWhere = sandbox && liveVerificationSandboxWhere(teamId, sandbox.projectId, sandbox.boardId)
  if (sandboxWhere && !await prisma.board.count({ where: sandboxWhere })) return 'target_required'

  const sameBasis = ticket.proof && ticket.proof.workId === basis.workId
    && ticket.proof.mergeAttestationId === basis.mergeAttestationId && ticket.proof.mergedSha === basis.mergedSha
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
    mergeConfirmation: basis.mergeAttestationId ? 'not_confirmed' : 'host_confirmed',
    targetRevision: ticket.targetRevision, evalRevision: ticket.liveVerificationRevision,
    mergedSha: basis.mergedSha, environment: target.url, flows: [],
    ...(tester && observations.size ? { tester } : {}),
    ...(ticket.status === 'in_progress' ? { retest: true as const } : {}),
    ...(ticket.proof?.standaloneProbeAt ? { standaloneProbeAt: ticket.proof.standaloneProbeAt } : {}),
  }
  const request = input.transport ?? pinnedFetch
  const deployedSha = await probeLiveDeploymentRevision(target.url, request)

  const staleObservations = !!(observations.size && deployedSha && deployedSha !== input.expectedDeployedSha)
  if (staleObservations) {
    observations.clear()
    delete proof.tester
  }
  const previouslyObserved = deployedSha && sameBasis && ticket.proof?.deployedSha === deployedSha
  const prior = sameBasis ? ticket.proof : undefined
  let deploymentNote: string | undefined
  if (deployedSha && (deployedSha === basis.mergedSha || (!basis.mergeAttestationId && (previouslyObserved
    || await input.includesMerge?.(deployedSha, basis.mergedSha))))) {
    if (input.probeOnly) return prior?.state ?? 'awaiting_deployment'
    // A busy scratch board leaves its Eval absent, so the next automatic check can retry on this revision.
    const pendingSandbox = prior?.state === 'awaiting_verification' && plan.some(row =>
      LiveVerificationEvalSchema.safeParse(row.liveVerification).data?.method === 'sandbox_ticket'
      && !prior.flows.some(flow => flow.evalId === row.id))
    if (!pendingSandbox && previouslyObserved && prior && !prior.deploymentIssue && !observations.size
      && (prior.state === 'verified' || !tester && !input.assertAuthorized
        && (prior.state === 'blocked' || prior.state === 'failed' || prior.state === 'awaiting_verification'))) return prior.state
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
        }, request)
        if (!outcome) {
          if (observations.size) return 'changed'
          complete = false
          continue
        }
        proof.flows.push({ evalId: evalRow.id, title: evalRow.title, ...outcome })
        continue
      }
      if (declaration?.method !== 'http_get') {
        const observation = observations.get(evalRow.id)
          if (observation) proof.flows.push({
            ...observation, title: evalRow.title, detail: redactDetectedSecrets(observation.detail)
          })
        else complete = false
        continue
      }
      const url = new URL(declaration.path, target.url)
      const flow = { evalId: evalRow.id, title: evalRow.title, outcome: 'failed' as const }
      if (url.origin !== new URL(target.url).origin) return 'invalid_evidence'
      try {
        const response = await fetchVerification(url, request)
        if (response.headers.get(LIVE_REVISION_HEADER) !== deployedSha) {
          await response.body?.cancel().catch(() => undefined)
          proof.flows.push({ ...flow, detail: `GET ${url.pathname} returned HTTP ${response.status} without the confirmed deployed revision.` })
          continue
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
    if (proof.state === 'awaiting_verification' && prior?.deployedSha && !previouslyObserved) {
      deploymentNote = `Deployment changed to ${deployedSha}. Run the declared live Evals again on that revision.`
    }
  } else if (prior?.deployedSha) {
    proof.deploymentIssue = deployedSha ? 'revision_mismatch' : 'revision_unavailable'
    if (prior.deploymentIssue === proof.deploymentIssue && prior.unexpectedDeployedSha === deployedSha) return 'failed'
    proof.state = 'failed'
    proof.deployedSha = prior.deployedSha
    proof.observedAt = prior.observedAt
    proof.unexpectedDeployedSha = deployedSha
    const detail = deployedSha
      ? `Deployment returned ${deployedSha}. It could not be verified to contain merged revision ${basis.mergedSha}.`
      : 'The deployment did not return its previously confirmed revision. No live flow could be checked.'
    deploymentNote = detail
    proof.flows = plan.map(row => ({ evalId: row.id, title: row.title, outcome: 'failed', detail }))
  }

  return prisma.$transaction(async tx => {
    await lockTicketForWork(tx, ticket.id)
    await tx.$queryRaw`SELECT id FROM projects WHERE id = ${ticket.projectId}::uuid FOR UPDATE`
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
    if (!isLiveVerificationCheckStatus(current) || current.status === 'in_progress' && !sameBasis) return 'review_required'

    await input.validateSource?.(tx)
    proof.flows = proof.flows.map(flow => ({
      ...flow, title: redactDetectedSecrets(flow.title), detail: redactDetectedSecrets(flow.detail)
    }))
    const note = deploymentNote ?? proof.flows.filter(flow => flow.outcome === 'failed').map(flow => `${flow.title}\n${flow.detail}`).join('\n\n')
    await tx.task.update({ where: { id: ticket.id }, data: {
      liveVerificationRequired: true, liveVerification: proof,
      ...(proof.state === 'failed' ? { status: 'in_progress' } : {}),
    } })
    if (deploymentNote || proof.state === 'verified' || proof.state === 'failed' || proof.state === 'blocked') {
      await tx.taskEvent.create({ data: { taskId: ticket.id, eventType: 'live_verification_checked', payload: proof } })
    }
    if (note) {
      if (proof.state === 'failed') await tx.taskBoardPlacement.deleteMany({ where: { taskId: ticket.id, sourceId: null,
        column: { category: { not: 'in_progress' } } } })
      await tx.taskComment.create({ data: {
        taskId: ticket.id, organizationId: ticket.organizationId, body: note,
        ...(tester?.kind === 'agent' ? { authorAgentId: tester.agentId }
          : tester?.kind === 'user' ? { authorUserId: tester.userId }
          : currentBasis.work ? { authorAgentId: currentBasis.work.agentId } : {}),
      } })
      if (proof.state === 'failed' && current.status !== 'in_progress') await recordTaskEvent(tx, {
        taskId: ticket.id, eventType: 'status_changed', scope: { organizationId: ticket.organizationId, projectId: ticket.projectId },
        payload: { from: current.status, to: 'in_progress', by: 'system', origin: { kind: 'system' } },
      })
      if (currentBasis.work) await wakeTicketVerification(tx, currentBasis.work, note)
      else if (proof.state === 'failed') await wakeStandaloneVerification(prisma, tx, current, teamId, note)
    } else if (proof.state === 'verified' && currentBasis.work) {
      await wakeTicketVerification(tx, currentBasis.work, `Live verification passed on ${proof.deployedSha}.`)
    }
    return proof.state
  })
}
