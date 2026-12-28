import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { devThreadAdmission, lockT3PhysicalThread, lockWriterFence, reserveTicketWriter } from '@nessie/executor-manage'
import { devT3ChoiceId, publicThreadUrl } from '@nessie/mcp-manage'
import { lockGoal } from '@nessie/team-admin'
import { mergedWriterTarget } from '../control/ticket-merge-reconciliation.js'
import { rememberSessionMove } from '../control/ticket-session-history.js'
import { goalAllowsTicketWake } from '../control/ticket-work-run.js'
import { confirmImport, type Candidate, type Discovery } from './dev-ticket-import.js'
import { idlePage } from './dev-ticket-import-proof.js'
import { checkBranch, checkTicketPulls, type FollowUp } from './dev-ticket-linked-pulls.js'
import { publisher, reconcilePull } from './dev-ticket-pull-request.js'
import { choiceScope, digest } from './dev-ticket-workspace.js'
import { currentWriter, readWriter, type LaunchIntent } from './dev-ticket-writer.js'
import { writerPullRequestUrl } from './repository-feedback-changes.js'
import { deliveryReceipt } from './ticket-work-delivery.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const refused = () => new Error('Check the ticket, PR and T3 import again before resuming. Do not start a copy.')

// A released row and its merge receipt are immutable history. This operation only
// claims an already running line of work. It never starts a session, sends text,
// opens a PR, imports conversation permissions or copies a prior approval.
export async function resumeFollowUp(ctx: BuiltinToolRuntimeContext, deps: Discovery, c: Candidate,
  selected: FollowUp, reauthorize: () => Promise<void>, host = publisher) {
  const { writer, db, encryption, link, triggerId } = deps
  const { thread } = c.page
  const { env, source, route } = c
  if (writer.workUnitId || !writer.releasedAt || !writer.withdrawnAt || !writer.prNumber || !writer.prHead
    || writer.pendingTurn || writer.publication || writer.intent.importAttempt || writer.intent.importSettlement
    || writer.intent.importSuccessor || link.role !== 'implementer' || !triggerId || !source.settled || !source.archived
    || source.snoozed || source.movedTo?.environmentId !== env.remoteEnvironmentId
    || source.movedTo.threadId !== thread.threadId || !idlePage(c.page) || thread.settled
    || !thread.latestRunId || !thread.worktreePath || route.isolation !== 'stock') throw refused()
  const { taskId, workId, projectId, teamId, organizationId, agentId } = writer
  const latest = thread.latestRunId
  const worktree = thread.worktreePath
  const previous = { from: writer.id, head: writer.prHead, number: writer.prNumber }
  const request = await host(route)
  const { followUp, liveName } = await checkTicketPulls(writer, thread.pullRequests ?? [], request)
  if (!followUp || selected.number !== followUp.number || selected.head !== followUp.head) throw refused()
  await checkBranch(writer, request, liveName, selected)
  const next = { ...writer, prNumber: selected.number }
  const url = writerPullRequestUrl(next)
  const result = await reconcilePull(next, route, { sessionId: writer.id, head: selected.head, pullRequestUrl: url },
    request, async () => false)
  await reauthorize()
  return db.$transaction(async tx => {
    await lockGoal(tx, { kind: 'ticket_work', id: workId })
    await lockT3PhysicalThread(tx, thread.threadId)
    await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${env.id}::uuid FOR UPDATE`
    if (!await lockWriterFence(tx, writer)) throw refused()
    const work = await tx.agentTicketWork.findFirst({ where: {
      id: workId, taskId, agentId, projectId, organizationId, triggerId, status: 'active', endedAt: null,
      awaitingAnswerAt: null, task: { assigneeAgentId: agentId, assigneeUserId: null,
        status: { in: ['in_progress', 'review'] } },
      trigger: { is: { status: 'active', retiredAt: null, enabled: true, type: 'ticket_changed', agentId } },
    }, select: { id: true, status: true, goalMetadata: true, deliveryReceipt: true } })
    const receipt = deliveryReceipt.parse(work?.deliveryReceipt ?? {})
    if (!work || !goalAllowsTicketWake(workId, work.status, work.goalMetadata) || receipt.hold
      || receipt.merge || receipt.deliveryPolicy || receipt.consent || receipt.approval
      || !await tx.run.count({ where: { id: ctx.run.id, status: 'running', agentId, ticketWorkId: workId, triggerId } })
      || (await mergedWriterTarget(tx, writer, link, true))?.triggerId !== triggerId) throw refused()
    const destination = await tx.devEnvironment.findFirstOrThrow({ where: { ...env, organizationId, teamId } })
    if (await devThreadAdmission(tx, encryption, destination, taskId, deps.ownerUserId)) throw refused()
    await confirmImport(tx, deps, c, true)
    const id = randomUUID()
    const requestKey = randomUUID()
    const configured = { instanceId: thread.providerInstanceId, model: thread.model, options: [] }
    const intent: LaunchIntent = {
      grant: c.grant, policy: digest(route), environmentId: env.id, instanceId: env.instanceId,
      t3ProjectId: route.t3ProjectId, repository: route.repository, checkedAt: new Date().toISOString(),
      provider: configured.instanceId, effort: null, exhausted: [], reason: 'Resumed a verified ticket follow-up.',
      choice: { model: thread.model, choiceId: devT3ChoiceId(choiceScope(route, encryption), configured.instanceId),
        options: [] },
      resumedRun: latest, transfer: { ...previous, marker: writer.intent.transfer?.marker ?? writer.id },
    }
    if (!await reserveTicketWriter(tx, { taskId, workId, projectId, teamId, organizationId, agentId,
      assignmentRevision: writer.assignmentRevision, generation: writer.generation, branch: writer.branch,
      source: 't3', id, requestKey, machineId: env.machineId,
      intent, transfer: previous, canonicalRepository: route.repository.host.toLowerCase() + '/'
        + route.repository.repositoryId })) throw refused()
    // The import sweep and another agent cannot concurrently pin or settle this copy.
    const claimed = await tx.$executeRaw`UPDATE dev_ticket_writers
      SET intent = (intent - 'importCleanup' - 'unsettledImportAt' - 'importToken')
        || jsonb_build_object('importSuccessor', ${id}::text)
      WHERE id = ${writer.id}::uuid AND withdrawn_at IS NOT NULL AND released_at IS NOT NULL
        AND intent = ${JSON.stringify(writer.intent)}::jsonb AND feedback_claim IS NULL`
    if (!claimed) throw refused()
    const fresh = await tx.devThreadLink.create({ data: {
      id, organizationId, teamId, taskId, agentId, projectId, environmentId: env.id, remoteProjectId: thread.projectId,
      threadId: thread.threadId, credentialDigest: c.credentialDigest, requestKey, requestDigest: digest([id, c.token]),
      runId: ctx.run.id, role: link.role, title: link.title, state: 'idle', openUrl: publicThreadUrl(thread.link),
      provider: configured.instanceId, model: configured.model,
    } })
    await tx.devTicketWriter.update({ where: { id }, data: { sessionId: thread.threadId, worktree, lastRunId: latest,
      configured, prNumber: result.number, prHead: result.head } })
    await tx.devTicketTurn.create({ data: { writerId: id, requestKey, digest: digest([id, latest]),
      runId: latest, receipt: { continued: true } } })
    await rememberSessionMove(tx, writer, link, { remoteEnvironmentId: env.remoteEnvironmentId,
      projectId: thread.projectId, threadId: thread.threadId }, id)
    await tx.agentTicketWork.update({ where: { id: workId }, data: {
      pullRequestUrl: url, lastPrState: 'OPEN', prSeenAt: new Date(), lastChecks: Prisma.DbNull,
      deliveryReceipt: { reviewKey: randomUUID() },
    } })
    const successor = await readWriter(tx, id)
    if (!successor) throw refused()
    await currentWriter(tx, successor, fresh, deps.readRoutes, true)
    return { sessionId: id, environmentId: env.id, resumed: true, launched: false, pullRequestUrl: url,
      head: result.head, reviewCarried: false, notice: 'Check the new head. Private turns remain withheld.' }
  }, { timeout: 30_000 })
}
