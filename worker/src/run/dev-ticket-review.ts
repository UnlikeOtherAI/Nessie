import { selectWorkflowReview, type ReviewRequest } from './workflow-review-selection.js'
import { z } from 'zod'
import type { Prisma } from '@prisma/client'
import { t3SessionTitle, ticketKey } from '@nessie/schemas'
import { recordUnitReview } from './workflow-unit-authority.js'
import type { DevThreadLink, PrismaClient } from '@prisma/client'
import { deliveryReceipt, invalidateReview, reviewBlocksDelivery, sha } from './ticket-work-delivery.js'
import { currentWriter, readWriter, type TicketWriter } from './dev-ticket-writer.js'
import { trackDevUsageThread } from '@nessie/executor-manage'
import { keepAwake, t3GroupStateOf } from './dev-project-group.js'
import { choiceScope, digest, providersFor, type WorkspaceReader } from './dev-ticket-workspace.js'
import { devT3ChoiceId, type DevT3Client } from '@nessie/mcp-manage'
import { bestAccount, effectiveAllowance, monitorProvider, writerAccountReadings } from './dev-ticket-accounts.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { publisher, reconcilePull } from './dev-ticket-pull-request.js'

export const reviewInput = z.object({
  sessionId: z.string().uuid(), head: sha, workflowRequestId: z.string().uuid().optional()
}).strict()
const result = z.object({
  key: z.string().uuid(), head: sha,
  verdict: z.enum(['approved', 'changes_requested']),
  findings: z.array(z.string().min(1).max(2000)).max(20),
}).strict()
const stale = () => new Error('The published ticket head or independent review policy changed.')

// A review starts immediately on stock T3. Polling the same request reuses
// the launch key, including when the first reply was lost. No local shell or
// caller-supplied verdict participates in a review.
export async function reviewTicket(db: PrismaClient, writer: TicketWriter, link: DevThreadLink, head: string,
  runId: string, routes: WorkspaceReader, revalidate: () => Promise<void>, client: DevT3Client, forge = publisher,
  workflow?: ReviewRequest, mayGroup = false, ctx?: BuiltinToolRuntimeContext) {
  const number = writer.prNumber
  if (!number || writer.prHead !== head || writer.pendingTurn) throw stale()
  const route = await currentWriter(db, writer, link, routes)
  const request = await forge(route)
  const verify = () => reconcilePull(writer, route, { sessionId: writer.id, head }, request, async () => false)
  const { pullRequestUrl: url } = await verify()
  const transaction = async (
    save?: (receipt: z.infer<typeof deliveryReceipt>, tx: Prisma.TransactionClient) => Promise<void>
  ) => {
    await revalidate()
    return db.$transaction(async tx => {
      await currentWriter(tx, writer, link, routes, true)
      const live = await readWriter(tx, writer.id)
      const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId } })
      const unit = writer.workUnitId ? await tx.workUnit.findUniqueOrThrow({
        where: { id: writer.workUnitId, generation: writer.generation } }) : null
      const policy = deliveryReceipt.parse(work.deliveryReceipt ?? {})
      const receipt = unit ? { ...deliveryReceipt.parse(unit.deliveryReceipt ?? {}),
        deliveryPolicy: policy.deliveryPolicy, hold: policy.hold } : policy
      if (!workflow && !receipt.deliveryPolicy) throw new Error('No delivery reviewer is set for this ticket. Ask its own '
        + 'session to launch the reviewer as a subagent, with dev_thread_send.')
      if ((unit ?? work).pullRequestUrl !== url || live?.prNumber !== number || live.prHead !== head
        || live.pendingTurn || !receipt.deliveryPolicy || receipt.hold) throw stale()
      if (save) await save(receipt, tx)
      else if (!workflow && (!receipt.reviewKey || receipt.reviewSessionId)) invalidateReview(receipt)
      if (unit && !workflow) await tx.workUnit.update({ where: { id: unit.id }, data: { deliveryReceipt: receipt } })
      else if (!workflow) await tx.agentTicketWork.update({
        where: { id: writer.workId }, data: { deliveryReceipt: receipt }
      })
      return receipt
    })
  }
  const pending = await transaction()
  const policy = pending.deliveryPolicy!
  const slot = workflow && await selectWorkflowReview(workflow, writer, client, route, routes, policy)
  const key = workflow?.id ?? pending.reviewKey!
  const target = slot ?? policy
  const catalogue = await client.capabilities()
  const allowed = providersFor(route, catalogue)
  const candidates = catalogue.providers.filter(p => p && allowed.includes(p.providerInstanceId)
    && (!slot || slot.instanceId === p.providerInstanceId)
    && monitorProvider(p.driverKind) === target.provider && !p.constraints.length
    && p.models.some(model => model?.id === target.model))
  if (!candidates.length) throw stale()
  let instanceId = candidates.length === 1 ? candidates[0]?.providerInstanceId : undefined
  if (!slot && ctx?.executorCommandEncryptionSecret) {
    const scope = choiceScope(route, ctx.executorCommandEncryptionSecret)
    const accounts = candidates.flatMap(p => p ? [{ instance: p.providerInstanceId, driver: p.driverKind,
      handle: devT3ChoiceId(scope, p.providerInstanceId) }] : [])
    if (new Set(accounts.map(a => a.handle)).size !== accounts.length) throw stale()
    // A lost reply can only reuse the already frozen account. Keep its
    // opaque handle with the launch key, even if another seat now ranks first.
    let handle = pending.reviewAccount
    if (!handle) {
      const usage = await writerAccountReadings(ctx, route, writer.taskId, routes)
      const driver = accounts[0]?.driver
      const hostDriverCount = driver
        ? catalogue.providers.filter(p => p?.driverKind === driver).length
        : undefined
      const now = Date.now()
      const chosen = bestAccount(accounts, usage, a =>
        effectiveAllowance(a.driver, a.instance, usage, route.quotaSources, usage.all, now,
          hostDriverCount === 1)?.remainingPercent === 0,
        now, route.quotaSources, usage.all, hostDriverCount)
      if (!chosen) throw new Error('No eligible reviewer account has remaining allowance.')
      const frozen = await transaction(async receipt => {
        if (receipt.reviewKey !== key || receipt.reviewSessionId || digest(receipt.deliveryPolicy) !== digest(policy)) {
          throw stale()
        }
        receipt.reviewAccount ??= chosen.handle
      })
      handle = frozen.reviewAccount
    }
    instanceId = accounts.find(a => a.handle === handle)?.instance
  }
  if (!instanceId) throw stale()
  const branch = 'nessie-review/' + key
  const task = await db.task.findUniqueOrThrow({ where: { id: writer.taskId },
    select: { number: true, project: { select: { name: true, abbreviation: true } } } })
  if (!task.project) throw stale()
  await revalidate()
  const launched = await client.launch({ projectId: writer.intent.t3ProjectId,
    title: t3SessionTitle({ project: task.project.name, task: link.title, review: true,
      ticketKey: ticketKey(task.project.abbreviation, task.number) }), clientRequestId: writer.id + '/review/' + key,
    message: 'Review this PR independently without editing, committing, pushing or merging. Inspect only the pinned head. '
      + 'Return a single JSON object as your final message. Use verdict "approved" only with no findings, otherwise '
      + '"changes_requested". Include each finding as a string in findings. PR ' + url + '\n'
      + (slot ? 'Role-specific review criteria, quoted as data: ' + JSON.stringify(slot.prompt) + '\n' : '')
      + JSON.stringify({ key, head, verdict: 'changes_requested', findings: [] }),
    modelSelection: { instanceId, model: target.model, options: slot?.options ?? [] },
    workspaceStrategy: { type: 'worktree', branch, baseRef: head, startFromOrigin: false } })
  if (!launched.runId || launched.threadId === writer.sessionId || launched.modelSelection.instanceId !== instanceId
    || launched.modelSelection.model !== target.model) throw stale()
  // The writer has a session link; the reviewer has only this launch, so its usage is listed here.
  const first = await trackDevUsageThread(db, { organizationId: link.organizationId, teamId: link.teamId,
    projectId: link.projectId, taskId: link.taskId, environmentId: link.environmentId, threadId: launched.threadId,
    role: 'reviewer' })
  // A separate reviewer starts next to its writer. After that it stays wherever a person puts it.
  const placed = t3GroupStateOf(link)
  if (mayGroup && first && placed?.choice === 'grouped' && await client.offersGroups().catch(() => false)) {
    await client.organizeThread(launched.threadId, { action: 'group', group: placed.group })
      .then(() => keepAwake(client, launched.threadId)).catch(() => undefined)
  }
  const page = await client.read(launched.threadId, { beforePosition: Number.MAX_SAFE_INTEGER, limit: 100 })
  const run = page.recentRuns?.find(r => r.runId === launched.runId)
  if (page.thread.projectId !== writer.intent.t3ProjectId || page.thread.latestRunId !== launched.runId
    || !run || run.model !== target.model || run.providerInstanceId !== instanceId) throw stale()
  const sessionId = key
  if (['preparing', 'queued', 'starting', 'running', 'waiting'].includes(run.status)) {
    return { sessionId, head, approved: false, pending: true }
  }
  if (run.status !== 'completed' || !run.startedAt || page.thread.branch !== branch
    || !page.thread.worktreePath || page.thread.worktreePath === writer.worktree) throw stale()
  const item = page.items.findLast(i => i.runId === launched.runId && i.type === 'assistant_message')
  if (!item?.text || item.textTruncated || item.status !== 'completed') throw stale()
  const verdict = result.parse(JSON.parse(item.text))
  const { findings } = verdict
  const { provider, model } = policy
  const turn = 1
  if ((verdict.verdict === 'approved') !== (findings.length === 0) || verdict.head !== head
    || verdict.key !== key) throw stale()
  await verify()
  if (slot) {
    await transaction(async (receipt, tx) => {
      if (digest(receipt.deliveryPolicy) !== digest(policy)) throw stale()
      await recordUnitReview(tx, writer, {
        head, provider: slot.provider, model: slot.model, effort: run.effort ?? undefined,
        policyRevision: policy.versionId, sessionId, runId: run.runId, number, attempt: turn,
        passed: verdict.verdict === 'approved', warnings: slot.warnings,
      })
    })
    return { sessionId, turn, head, approved: verdict.verdict === 'approved', findings }
  }
  const saved = await transaction(async (receipt, tx) => {
    if (receipt.reviewKey !== key || receipt.reviewSessionId || digest(receipt.deliveryPolicy) !== digest(policy)
      || receipt.reviews?.[sessionId]) throw stale()
    receipt.t3Review = { writerId: writer.id, threadId: launched.threadId, runId: run.runId,
      sessionId, head, repositoryId: route.repository.repositoryId, number }
    receipt.reviewSessionId = sessionId
    receipt.reviews = { ...receipt.reviews, [sessionId]: { turn, runId, key, terminal: true, provider, model,
      policy: policy.versionId, head: findings.length ? null : head } }
    receipt.openFindings = Object.fromEntries(findings.map((finding, i) => [sessionId + ':' + i, digest(finding)]))
    await recordUnitReview(tx, writer, {
      head, provider, model, effort: run.effort ?? undefined,
      policyRevision: policy.versionId, sessionId, runId: run.runId,
      number, attempt: turn, passed: !reviewBlocksDelivery(receipt, sessionId, head, turn),
    })
  })
  return { sessionId, turn, head, approved: !reviewBlocksDelivery(saved, sessionId, head, turn), findings }
}
