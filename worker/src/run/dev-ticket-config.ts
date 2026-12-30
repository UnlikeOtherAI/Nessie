import { isDeepStrictEqual } from 'node:util'
import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import { lockT3PhysicalThread } from '@nessie/executor-manage'
import { devT3ChoiceId, safeDevT3Field, t3TurnBusy, type DevT3Client } from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { z } from 'zod'
import { isFableModel } from './dev-ticket-model-role.js'
import { monitorProvider, verifyAccount } from './dev-ticket-placement.js'
import { writerAccountReadings } from './dev-ticket-accounts.js'
import {
  choiceScope, verifyChoice, writerSelection,
  type Choice, type TicketWorkspace, type WorkspaceReader,
} from './dev-ticket-workspace.js'
import { currentWriter, readWriter, type LaunchIntent, type TicketWriter } from './dev-ticket-writer.js'
import { clearProvenStalePending } from './dev-ticket-stale-pending.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

type Page = Awaited<ReturnType<DevT3Client['read']>>
type ThreadHeader = Page['thread']
type SelectionOption = { id: string; value: string | boolean }

const ordered = (options: readonly SelectionOption[]) =>
  [...options].sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1)

export function selectionsMatch(
  left: { instanceId: string; model: string; options: readonly SelectionOption[] },
  right: { instanceId: string; model: string; options: readonly SelectionOption[] },
) {
  return isDeepStrictEqual(
    { instanceId: left.instanceId, model: left.model, options: ordered(left.options) },
    { instanceId: right.instanceId, model: right.model, options: ordered(right.options) },
  )
}

/**
 * Whether an observed provider/model change on a live T3 thread is admissible
 * under this ticket's workspace policy (never Fable, never workflow work units,
 * and on isolated workspaces only an operator-allowlisted provider).
 */
export function canAdoptThreadModel(
  writer: Pick<TicketWriter, 'workUnitId'>,
  route: Pick<TicketWorkspace, 'isolation' | 'providers'>,
  thread: Pick<ThreadHeader, 'providerInstanceId' | 'model'>,
) {
  if (writer.workUnitId) return false
  if (isFableModel(thread.model)) return false
  if (!safeDevT3Field(thread.providerInstanceId) || !safeDevT3Field(thread.model)) return false
  return route.isolation === 'stock' || route.providers.includes(thread.providerInstanceId)
}

/**
 * Sync the writer and thread link when a session switched its own provider or
 * model in T3 Code (for example after the ticket agent told it to run
 * `t3_thread_configure`, or after a change in T3 Code).
 */
export async function followThreadConfig(
  db: PrismaClient,
  writer: TicketWriter,
  link: DevThreadLink,
  route: TicketWorkspace,
  page: Page,
  encryption?: EncryptionKeyRingInput,
): Promise<{ writer: TicketWriter; link: DevThreadLink; changed: boolean }> {
  const { thread } = page
  if (writer.pendingTurn || writer.releasedAt || writer.withdrawnAt
    || thread.threadId !== writer.sessionId || thread.projectId !== writer.intent.t3ProjectId
    || thread.archived || thread.settled || !thread.worktreePath
    || (writer.worktree && writer.worktree !== thread.worktreePath)
    || (thread.providerInstanceId === writer.intent.provider && thread.model === writer.intent.choice.model)
    || !canAdoptThreadModel(writer, route, thread)) {
    return { writer, link, changed: false }
  }
  const choiceId = encryption
    ? devT3ChoiceId(choiceScope(route, encryption), thread.providerInstanceId)
    : writer.intent.choice.choiceId
  const nextChoice: Choice = { choiceId, model: thread.model, options: [] }
  const runId = thread.latestRunId ?? writer.lastRunId
  const matchedRun = page.recentRuns?.find(run => run.runId === runId
    && run.providerInstanceId === thread.providerInstanceId && run.model === thread.model)
  const nextIntent: LaunchIntent = {
    ...writer.intent,
    provider: thread.providerInstanceId,
    choice: nextChoice,
    effort: matchedRun?.effort ?? null,
    checkedAt: new Date().toISOString(),
    reason: 'Session changed provider or model in T3 Code.',
  }
  const nextConfigured = {
    instanceId: thread.providerInstanceId, model: thread.model, options: [] as SelectionOption[],
  }
  const updated = await db.$transaction(async tx => {
    const count = await tx.$executeRaw`
      UPDATE dev_ticket_writers
      SET intent = (${JSON.stringify(nextIntent)}::jsonb - 'importWatch')
            || (CASE WHEN intent ? 'importWatch' THEN jsonb_build_object('importWatch', intent->'importWatch')
                  ELSE '{}'::jsonb END),
          configured = ${JSON.stringify(nextConfigured)}::jsonb
      WHERE id = ${writer.id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL
        AND pending_turn IS NULL AND session_id = ${writer.sessionId}
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}`
    if (!count) return false
    await tx.devThreadLink.updateMany({
      where: { id: link.id, threadId: writer.sessionId },
      data: { provider: thread.providerInstanceId, model: thread.model },
    })
    return true
  })
  if (!updated) return { writer, link, changed: false }
  const [freshWriter, freshLink] = await Promise.all([
    readWriter(db, writer.id),
    db.devThreadLink.findUnique({ where: { id: link.id } }),
  ])
  return { writer: freshWriter ?? writer, link: freshLink ?? link, changed: true }
}

const configureArgs = z.object({
  sessionId: z.string().uuid(),
  requestKey: z.string().uuid(),
  modelSelection: writerSelection,
  selectionReason: z.string().trim().min(1).max(300),
}).strict()

/** Switch provider, model, or effort on an idle linked T3 thread via `t3_thread_configure`. */
export async function configureTicketThread(
  ctx: BuiltinToolRuntimeContext,
  writer: TicketWriter,
  link: DevThreadLink,
  client: DevT3Client,
  args: unknown,
  checkAdmission: (tx: Prisma.TransactionClient) => Promise<void>,
  readRoutes: WorkspaceReader,
) {
  const input = configureArgs.parse(args)
  const { prisma, executorCommandEncryptionSecret: ring } = ctx
  if (!ring || !link.threadId) throw new Error('Ticket thread configuration is unavailable.')
  if (writer.workUnitId) throw new Error('Workflow work unit sessions keep their assigned model.')
  if (writer.pendingTurn) throw new Error('Reconcile the pending T3 turn before changing the provider or model.')
  if (await prisma.devTicketCoordination.count({ where: { writerId: writer.id, leaseUntil: { gt: new Date() } } })) {
    throw new Error('Wait for the current coordinated T3 turn before changing the provider or model.')
  }
  await prisma.$transaction(checkAdmission)
  const page = await client.read(link.threadId, { limit: 1 }, 50)
  if (page.thread.archived || page.thread.settled) {
    await prisma.devTicketWriter.updateMany({
      where: { id: link.id, releasedAt: null },
      data: { withdrawnAt: new Date(), pendingTurn: null, pendingDigest: null },
    })
    throw new Error('This T3 thread was retired.')
  }
  if (!page.thread.worktreePath || page.thread.projectId !== writer.intent.t3ProjectId
    || (writer.worktree && writer.worktree !== page.thread.worktreePath)) {
    throw new Error('T3 writer workspace is not confirmed.')
  }
  const effective = await clearProvenStalePending(prisma, client, writer, page.thread, page.items)
  if (t3TurnBusy(effective)) {
    throw new Error('Wait for the current T3 turn to finish before changing the provider or model.')
  }
  const route = await currentWriter(prisma, writer, link, readRoutes)
  const usage = await writerAccountReadings(ctx, route, writer.taskId, readRoutes)
  const selected = await verifyChoice(route, client, {
    environmentId: link.environmentId,
    t3ProjectId: link.remoteProjectId,
    selectionReason: input.selectionReason,
  }, input.modelSelection, ring, verifyAccount(route, usage))
  const configured = await client.configure(link.threadId, selected.modelSelection)
  if (!selectionsMatch(configured.modelSelection, selected.modelSelection)) {
    throw new Error('T3 did not accept the requested provider or model configuration.')
  }
  const nextIntent: LaunchIntent = {
    ...writer.intent,
    family: monitorProvider(selected.driver),
    provider: configured.modelSelection.instanceId,
    choice: input.modelSelection,
    effort: selected.effort,
    checkedAt: selected.checkedAt,
    reason: input.selectionReason,
  }
  const savedConfig = configured.modelSelection
  await prisma.$transaction(async tx => {
    await lockT3PhysicalThread(tx, link.threadId!)
    await checkAdmission(tx)
    await currentWriter(tx, writer, link, readRoutes, true)
    const updated = await tx.$executeRaw`
      UPDATE dev_ticket_writers
      SET intent = (${JSON.stringify(nextIntent)}::jsonb - 'importWatch')
            || (CASE WHEN intent ? 'importWatch' THEN jsonb_build_object('importWatch', intent->'importWatch')
                  ELSE '{}'::jsonb END),
          configured = ${JSON.stringify(savedConfig)}::jsonb
      WHERE id = ${writer.id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL
        AND pending_turn IS NULL AND session_id = ${link.threadId}
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}`
    if (!updated) throw new Error('Stale ticket writer.')
    await tx.devThreadLink.update({
      where: { id: link.id },
      data: { provider: savedConfig.instanceId, model: savedConfig.model },
    })
  })
  return {
    sessionId: link.id,
    choice: input.modelSelection,
    configured: { model: savedConfig.model, options: savedConfig.options },
  }
}
