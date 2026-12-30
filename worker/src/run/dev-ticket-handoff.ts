import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { allowsExternalTicketLaunch, devThreadAdmission, liveDevThreadStates, lockT3PhysicalThread } from '@nessie/executor-manage'
import { devT3ChoiceId, publicThreadUrl, t3State, type DevT3Client } from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { goalAllowsTicketWake } from '../control/ticket-work-run.js'
import { rememberSessionMove } from '../control/ticket-session-history.js'
import { deliveryReceipt } from './ticket-work-delivery.js'
import { carriedT3Group, rememberMovedGroup } from './dev-project-group.js'
import { coordinationScope, endChildNotices } from './dev-ticket-coordination.js'
import { confirmImport, discoverImports, observeActiveImports, sameRepository, selectImport,
  type Candidate, type Discovery } from './dev-ticket-import.js'
import { idlePage, type Page } from './dev-ticket-import-proof.js'
import { choiceScope, digest, type Choice, type TicketWorkspace, type WorkspaceReader } from './dev-ticket-workspace.js'
import { currentWriter, launchGrant, readWriter, type LaunchIntent, type TicketWriter } from './dev-ticket-writer.js'

async function moveAllowed(db: Prisma.TransactionClient, writer: TicketWriter) {
  const work = await db.agentTicketWork.findFirst({ where: { id: writer.workId, status: 'active', endedAt: null,
    trigger: { is: { status: 'active', enabled: true, retiredAt: null,
      agentId: writer.agentId, type: 'ticket_changed' } },
    task: { status: { in: ['in_progress', 'review'] } } },
    select: { id: true, status: true, goalMetadata: true, deliveryReceipt: true } })
  return !!work && goalAllowsTicketWake(work.id, work.status, work.goalMetadata)
    && !deliveryReceipt.parse(work.deliveryReceipt ?? {}).hold
}

type SelectionOption = { id: string; value: string | boolean }
export type RebindTarget = {
  verify?: (tx: Prisma.TransactionClient) => Promise<unknown>
  supersede?: string
  recordSettledMove?: (tx: Prisma.TransactionClient, current: TicketWriter, link: DevThreadLink) => Promise<void>
  env: { id: string; instanceId: string; machineId: string }
  route: TicketWorkspace
  credentialDigest: string
  threadId: string
  worktree: string | null
  lastRunId: string | null
  configured: { instanceId: string; model: string; options: SelectionOption[] }
  choice: Choice
  family?: string
  effort: string | boolean | null
  checkedAt: string
  reason: string
  state: string
  openUrl: string | null
  turns: Prisma.DevTicketTurnCreateManyInput[]
}

/**
 * Atomically rebind an active stock ticket session (`DevThreadLink` +
 * `DevTicketWriter`) to another granted Computer while preserving `sessionId`,
 * `branch`, pull request linkage, and ticket exclusivity.
 */
export async function rebindTicketSession(
  db: PrismaClient,
  writer: TicketWriter,
  link: DevThreadLink,
  readRoutes: WorkspaceReader,
  encryption: EncryptionKeyRingInput,
  ownerUserId: string | null,
  target: RebindTarget,
) {
  return db.$transaction(async tx => {
    for (const threadId of [...new Set([link.threadId, target.threadId].filter((v): v is string => !!v))].sort()) {
      await lockT3PhysicalThread(tx, threadId)
    }
    for (const envId of [...new Set([link.environmentId, target.env.id])].sort()) {
      await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${envId}::uuid FOR UPDATE`
    }
    await currentWriter(tx, writer, link, readRoutes, true)
    if (writer.pendingTurn !== (target.supersede ?? null) || (target.supersede && !target.verify)) {
      throw new Error('An unconfirmed send still belongs to this writer.')
    }
    if (await tx.devThreadLink.count({
      where: { environmentId: target.env.id, threadId: target.threadId, id: { not: link.id } },
    })) throw new Error('Target T3 thread is already linked to another ticket session.')
    const envRow = await tx.devEnvironment.findFirst({
      where: {
        id: target.env.id, organizationId: writer.organizationId, teamId: writer.teamId,
        instanceId: target.env.instanceId, machineId: target.env.machineId,
      },
    })
    if (!envRow || !await allowsExternalTicketLaunch(tx, writer.projectId, target.env.id,
      target.env.machineId, target.route.repository)) {
      throw new Error('Target Computer workspace or grant changed.')
    }
    const scope = coordinationScope(writer)
    if (await tx.devTicketCoordination.count({ where: { ...scope, OR: [
      { status: { in: ['ready', 'sending'] } }, { leaseUntil: { gt: new Date() } },
    ] } })) throw new Error('Finish the queued ticket answer before moving the session.')
    await endChildNotices(tx, writer.id, 'closed')
    await tx.devTicketCoordination.updateMany({ where: { ...scope, kind: 'question',
      status: { in: ['open', 'classified', 'human'] } }, data: { status: 'closed' } })
    const sameMachine = target.env.machineId === writer.machineId
    const admission = await devThreadAdmission(tx, encryption, envRow, writer.taskId, ownerUserId, {
      id: link.id, active: sameMachine && liveDevThreadStates.some(s => s === link.state),
      settledMove: target.recordSettledMove && target.state === 'closed' ? 'destination' : undefined,
    })
    if (admission) throw new Error(admission)
    const targetGrant = await launchGrant(tx, writer, target.env.instanceId)
    const matchedRoute = (await readRoutes(writer)).find(r =>
      r.isolation === 'stock' && r.environmentId === target.env.id && r.machineId === target.env.machineId
      && sameRepository(r.repository, target.route.repository))
    if (!matchedRoute) throw new Error('Target Computer workspace is no longer admitted.')
    const policy = digest({ ...matchedRoute, t3ProjectId: target.route.t3ProjectId })
    await target.verify?.(tx)
    if (target.supersede) {
      if (!await moveAllowed(tx, writer)
        || await tx.devTicketCoordination.count({ where: { ...scope, OR: [
          { kind: 'session' }, { requestId: target.supersede }, { status: { in: ['ready', 'sending'] } },
        ] } })) throw new Error('The pending ticket request is still held.')
      // A confirmed move supersedes the old destination. Delivery there is
      // unknown. Consume the key without inventing a successful T3 run or
      // permitting the caller to replay the instruction on the new Computer.
      await tx.devTicketTurn.create({ data: { writerId: writer.id, requestKey: target.supersede,
        digest: digest(['supersededByMove', target.supersede]), runId: 'superseded:' + target.supersede,
        receipt: { supersededByMove: true, delivery: 'unknown' } } })
    }
    const nextIntent: LaunchIntent = {
      ...writer.intent,
      importWatch: undefined,
      approvedMoveSettlement: undefined,
      recoveredMergeRun: undefined,
      resumedRun: undefined,
      unconfirmedMoveRun: target.supersede ? target.lastRunId ?? undefined : undefined,
      originalEnvironmentId: writer.intent.originalEnvironmentId ?? link.environmentId,
      grant: targetGrant,
      policy,
      instanceId: target.env.instanceId,
      environmentId: target.env.id,
      t3ProjectId: target.route.t3ProjectId,
      repository: matchedRoute.repository,
      choice: target.choice,
      checkedAt: target.checkedAt,
      reason: target.reason,
      effort: target.effort,
      provider: target.configured.instanceId,
      ...(target.family ? { family: target.family } : {}),
    }
    // A feedback reservation belongs to its own delivery protocol. It must
    // reconcile on the old thread. Invalidate any concurrent observation so
    // it cannot arm a notice from a snapshot of the previous destination.
    const updated = await tx.$executeRaw`
      UPDATE dev_ticket_writers
      SET machine_id = ${target.env.machineId}::uuid,
          session_id = ${target.threadId},
          worktree = ${target.worktree},
          last_run_id = ${target.lastRunId},
          intent = ${JSON.stringify(nextIntent)}::jsonb,
          configured = ${JSON.stringify(target.configured)}::jsonb,
          pending_turn = NULL, pending_digest = NULL, observed = NULL,
          last_wake = NULL, feedback_claim = NULL, feedback_checked_at = NULL
      WHERE id = ${writer.id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL
        AND pending_turn IS NOT DISTINCT FROM ${target.supersede ?? null}::uuid
        AND (pending_turn IS NULL OR (feedback_state #>> '{outbox,key}') IS DISTINCT FROM pending_turn::text)
        AND session_id = ${writer.sessionId}
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}`
    if (!updated) throw new Error('Stale ticket writer.')
    await rememberSessionMove(tx, writer, link, { remoteEnvironmentId: envRow.remoteEnvironmentId,
      projectId: target.route.t3ProjectId, threadId: target.threadId })
    const freshLink = await tx.devThreadLink.update({
      where: { id: link.id },
      data: {
        environmentId: target.env.id,
        remoteProjectId: target.route.t3ProjectId,
        threadId: target.threadId,
        credentialDigest: target.credentialDigest,
        provider: target.configured.instanceId,
        model: target.configured.model,
        openUrl: target.openUrl,
        state: target.state,
        waitingKind: null,
        pollPosition: null,
        requestCheckAt: null,
        pauseAttemptAt: null,
        pauseDeliveredAt: null,
        fencedAt: null,
        organizeState: Prisma.DbNull,
        groupState: await carriedT3Group(tx, link.id),
      },
    })
    if (target.turns.length) {
      await tx.devTicketTurn.createMany({ data: target.turns, skipDuplicates: true })
    }
    const freshWriter = await readWriter(tx, writer.id)
    if (!freshWriter) throw new Error('Stale ticket writer.')
    if (target.recordSettledMove) {
      if (!target.supersede || !target.verify) throw new Error('Missing move receipt.')
      await target.recordSettledMove(tx, freshWriter, freshLink)
    }
    return { writer: freshWriter, link: freshLink }
  }, { timeout: target.recordSettledMove ? 45_000 : 30_000 })
}

export type HandedOffResult = {
  writer: TicketWriter
  link: DevThreadLink
  route: TicketWorkspace
  client: DevT3Client
  credentialDigest: string
  page: Page
  env: { id: string; instanceId: string; machineId: string }
}

/** The source receipt or verified T3 import history identifies the destination, never a branch alone. */
export async function followHandedOffSession(deps: Discovery & {
  destination?: { environmentId: string; threadId: string } | null
  pendingMove?: { environmentId: string; threadId: string }
  token?: string
  unresolved?: (summary: string) => void
  move?: { requestKey: string; digest: string }
}): Promise<HandedOffResult | null> {
  const { db, writer, link, readRoutes, encryption, ownerUserId } = deps
  if (writer.releasedAt || writer.withdrawnAt || writer.workUnitId || deps.route.isolation !== 'stock') return null
  const pending = writer.pendingTurn
  if (pending && (!deps.pendingMove || deps.move || deps.token || deps.destination)) return null
  if (pending && !await moveAllowed(db, writer)) return null
  // The feedback sweep resolves this request against the original Computer,
  // even if the repository trigger was disabled. The update rechecks ownership.
  if (pending && await db.devTicketWriter.count({ where: { id: writer.id,
    feedbackState: { path: ['outbox', 'key'], equals: pending } } })) return null
  const scan = pending ? { ...await discoverImports(deps, deps.pendingMove), held: true }
    : await observeActiveImports(deps)
  const chosen = selectImport(scan, deps.token)
  if (!chosen || !idlePage(chosen.page) || chosen.page.thread.settled) {
    // A Computer we cannot inspect is not evidence that an ordinary archive was a move.
    const destination = scan.movedTo ?? deps.destination
    if (destination || scan.held || scan.candidates.length) deps.unresolved?.(digest([
      link.threadId, destination ?? null, scan.watch,
      scan.candidates.map(c => [c.token, c.page.thread.pendingRequestCount, c.page.thread.status])]))
    return null
  }
  const { thread } = chosen.page
  if (deps.destination && (deps.destination.environmentId !== chosen.env.remoteEnvironmentId
    || deps.destination.threadId !== thread.threadId)) return null
  const target = handoffTarget(chosen, encryption)
  const { choice, turns } = target
  if (deps.move) turns.push({ writerId: writer.id, requestKey: deps.move.requestKey, digest: deps.move.digest,
    runId: 'move:' + deps.move.requestKey, receipt: { sessionId: writer.id, environmentId: chosen.env.id,
      t3ProjectId: thread.projectId, mode: 'adopted', state: t3State(thread.status), choice } })
  await rememberMovedGroup(db, chosen.sourceClient, link, chosen.source)
  const rebound = await rebindTicketSession(db, writer, link, readRoutes, encryption, ownerUserId, {
    supersede: pending ?? undefined,
    verify: tx => confirmImport(tx, deps, chosen, true),
    ...target,
  })
  return { ...rebound, route: chosen.route, client: chosen.client, credentialDigest: chosen.credentialDigest,
    page: chosen.page, env: chosen.env }
}

export function handoffTarget(chosen: Candidate, encryption: EncryptionKeyRingInput) {
  const { thread } = chosen.page
  const turns = chosen.proof.rows
  const choice: Choice = {
    choiceId: devT3ChoiceId(choiceScope(chosen.route, encryption), thread.providerInstanceId),
    model: thread.model,
    options: [],
  }
  const matchedRun = chosen.page.recentRuns?.find(run => run.runId === thread.latestRunId
    && run.providerInstanceId === thread.providerInstanceId && run.model === thread.model)
  return {
    env: chosen.env,
    route: chosen.route,
    credentialDigest: chosen.credentialDigest,
    threadId: thread.threadId,
    worktree: thread.worktreePath ?? null,
    lastRunId: thread.latestRunId ?? null,
    configured: { instanceId: thread.providerInstanceId, model: thread.model, options: [] },
    choice,
    effort: matchedRun?.effort ?? null,
    checkedAt: new Date().toISOString(),
    reason: 'Followed T3 thread handoff to destination Computer.',
    state: t3State(thread.status),
    openUrl: publicThreadUrl(thread.link),
    turns,
  }
}
