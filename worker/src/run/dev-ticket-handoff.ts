import { randomUUID } from 'node:crypto'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import {
  allowsExternalTicketLaunch, devThreadAdmission, liveDevThreadStates, lockT3PhysicalThread,
  verifiedDevEnvironmentMachine,
} from '@nessie/executor-manage'
import {
  DEV_T3_CATALOG_ID, DevT3Error, devT3ChoiceId, devT3Connection, devThreadGrantees,
  isTicketAudienceLineage, publicThreadUrl, t3State, type DevT3Client, type SecretResolver,
} from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { z } from 'zod'
import { canAdoptThreadModel } from './dev-ticket-config.js'
import { coordinationScope, coordinationSession } from './dev-ticket-coordination.js'
import {
  choiceScope, digest, matchingProjects, type Choice, type TicketWorkspace, type WorkspaceReader,
} from './dev-ticket-workspace.js'
import {
  currentWriter, launchGrant, readWriter, WriterWithdrawn, type LaunchIntent, type TicketWriter,
} from './dev-ticket-writer.js'

type Page = Awaited<ReturnType<DevT3Client['read']>>
type SelectionOption = { id: string; value: string | boolean }
const receiptAudience = z.object({ audience: z.unknown() })
const TAIL = 1000

const projectAudience = (turns: { receipt: Prisma.JsonValue }[], projectId: string) => turns
  .map(turn => receiptAudience.safeParse(turn.receipt).data?.audience)
  .find(value => isTicketAudienceLineage(value, projectId)) as Prisma.InputJsonValue | undefined

export const sameRepository = (a: TicketWorkspace['repository'], b: TicketWorkspace['repository']) =>
  a.provider === b.provider && a.host === b.host && a.repositoryId === b.repositoryId
  && a.repository.toLowerCase() === b.repository.toLowerCase() && a.base === b.base

/** Record continuation turns on an adopted thread while preserving the project audience fence. */
export async function adoptedTurns(
  db: PrismaClient,
  client: DevT3Client,
  writer: TicketWriter,
  projectId: string,
  page: Page,
): Promise<Prisma.DevTicketTurnCreateManyInput[]> {
  const priorTurns = await db.devTicketTurn.findMany({
    where: { writerId: writer.id },
    select: { runId: true, receipt: true },
  })
  const latestPrior = priorTurns.filter(turn => turn.runId === writer.lastRunId)
  const priorAudience = projectAudience(latestPrior.length ? latestPrior : priorTurns, projectId)
  const history = await client.read(page.thread.threadId, { limit: TAIL, beforePosition: Number.MAX_SAFE_INTEGER }, 50)
  const order = new Set(history.items.flatMap(item => item.runId ?? []))
  if (page.thread.latestRunId) order.add(page.thread.latestRunId)
  const recorded = new Set(priorTurns.map(turn => turn.runId))
  const written = new Set(history.items.filter(item => item.type === 'user_message').map(item => item.runId))
  let audience = priorAudience
  const rows: Prisma.DevTicketTurnCreateManyInput[] = []
  for (const runId of order) {
    if (recorded.has(runId)) continue
    if (written.has(runId)) audience = undefined
    rows.push({
      writerId: writer.id,
      requestKey: randomUUID(),
      digest: digest({ runId }),
      runId,
      receipt: { continued: true, ...(audience ? { audience } : {}) },
    })
  }
  return rows
}

export type RebindTarget = {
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
    await tx.devTicketCoordination.updateMany({ where: { ...scope, kind: 'question',
      status: { in: ['open', 'classified', 'human'] } }, data: { status: 'closed' } })
    const sameMachine = target.env.machineId === writer.machineId
    const admission = await devThreadAdmission(tx, encryption, envRow, writer.taskId, ownerUserId, {
      id: link.id, active: sameMachine && liveDevThreadStates.some(s => s === link.state),
    })
    if (admission) throw new Error(admission)
    const targetGrant = await launchGrant(tx, writer, target.env.instanceId)
    const matchedRoute = (await readRoutes(writer)).find(r =>
      r.isolation === 'stock' && r.environmentId === target.env.id && r.machineId === target.env.machineId
      && sameRepository(r.repository, target.route.repository))
    if (!matchedRoute) throw new Error('Target Computer workspace is no longer admitted.')
    const policy = digest({ ...matchedRoute, t3ProjectId: target.route.t3ProjectId })
    const nextIntent: LaunchIntent = {
      ...writer.intent,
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
    const updated = await tx.$executeRaw`
      UPDATE dev_ticket_writers
      SET machine_id = ${target.env.machineId}::uuid,
          session_id = ${target.threadId},
          worktree = ${target.worktree},
          last_run_id = ${target.lastRunId},
          intent = ${JSON.stringify(nextIntent)}::jsonb,
          configured = ${JSON.stringify(target.configured)}::jsonb,
          observed = NULL,
          last_wake = NULL
      WHERE id = ${writer.id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL
        AND pending_turn IS NULL AND session_id = ${writer.sessionId}
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}`
    if (!updated) throw new Error('Stale ticket writer.')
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
        pauseAttemptAt: null,
        pauseDeliveredAt: null,
        fencedAt: null,
        organizeState: Prisma.DbNull,
      },
    })
    if (target.turns.length) {
      await tx.devTicketTurn.createMany({ data: target.turns, skipDuplicates: true })
    }
    const freshWriter = await readWriter(tx, writer.id)
    if (!freshWriter) throw new Error('Stale ticket writer.')
    return { writer: freshWriter, link: freshLink }
  })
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

/**
 * Discover a session that moved itself to another granted Computer in the same
 * team via T3 Code's native `t3_thread_handoff` tool. Fails closed unless
 * exactly one live unlinked thread on this writer's issued branch is found.
 */
export async function followHandedOffSession(deps: {
  destination?: { environmentId: string; threadId: string } | null
  db: PrismaClient
  writer: TicketWriter
  link: DevThreadLink
  route: TicketWorkspace
  readRoutes: WorkspaceReader
  resolver: SecretResolver
  connect: typeof devT3Connection
  encryption: EncryptionKeyRingInput
  triggerId: string | null
  ownerUserId: string | null
}): Promise<HandedOffResult | null> {
  const { db, writer, link, route, readRoutes, resolver, connect, encryption, triggerId, ownerUserId } = deps
  if (writer.workUnitId || writer.pendingTurn || writer.releasedAt || writer.withdrawnAt
    || route.isolation !== 'stock' || (await coordinationSession(db, writer))?.kind === 'session') return null
  const otherEnvs = await db.devEnvironment.findMany({
    where: {
      organizationId: writer.organizationId,
      teamId: writer.teamId,
      id: { not: link.environmentId },
      ...(deps.destination ? { remoteEnvironmentId: deps.destination.environmentId } : {}),
      instanceId: { not: null },
      machineId: { not: null },
    },
    orderBy: { id: 'asc' },
    take: 50,
  })
  if (!otherEnvs.length) return null
  const routes = await readRoutes(writer)
  const candidates: Array<{
    env: { id: string; instanceId: string; machineId: string }
    route: TicketWorkspace
    client: DevT3Client
    credentialDigest: string
    page: Page
  }> = []
  for (const row of otherEnvs) {
    if (!row.instanceId || !row.machineId) continue
    const [instance, grantees] = await Promise.all([
      db.mcpServerInstance.findFirst({
        where: { id: row.instanceId, organizationId: writer.organizationId, scopeType: 'user',
          catalogEntryId: DEV_T3_CATALOG_ID },
        select: { installedBy: true, scopeId: true },
      }),
      devThreadGrantees(db, row.instanceId, writer.organizationId),
    ])
    if (!instance || instance.installedBy !== instance.scopeId || !grantees.includes(writer.agentId)) continue
    const hasGrant = await launchGrant(db, writer, row.instanceId).then(() => true, error => {
      if (error instanceof WriterWithdrawn) return false
      throw error
    })
    if (!hasGrant) continue
    const verifiedMachine = await verifiedDevEnvironmentMachine(
      db, { organizationId: writer.organizationId, teamId: writer.teamId }, row.instanceId, row.machineId,
    )
    if (!verifiedMachine || verifiedMachine !== row.machineId) continue
    if (!await allowsExternalTicketLaunch(db, writer.projectId, row.id, row.machineId, route.repository)) continue
    const candidateRoute = routes.find(r => r.isolation === 'stock' && r.environmentId === row.id
      && r.machineId === row.machineId && sameRepository(r.repository, route.repository))
    if (!candidateRoute) continue
    const blocked = await devThreadAdmission(db, encryption, row, writer.taskId, ownerUserId, {
      id: link.id, active: row.machineId === writer.machineId && liveDevThreadStates.some(s => s === link.state),
    })
    if (blocked) continue
    let remote: Awaited<ReturnType<typeof devT3Connection>>
    try {
      remote = await connect(db, resolver, writer.organizationId, row.instanceId, triggerId)
    } catch (error) {
      if (error instanceof DevT3Error) continue
      throw error
    }
    let projectIds: string[]
    try {
      projectIds = (await remote.client.projects()).map(project => project.id)
    } catch (error) {
      if (error instanceof DevT3Error) continue
      throw error
    }
    const matchedProjects = await matchingProjects(candidateRoute, remote.client, projectIds).catch(error => {
      if (error instanceof DevT3Error) return []
      throw error
    })
    for (const proj of matchedProjects) {
      const found = await remote.client.findBranch(proj.t3ProjectId, writer.branch).catch(error => {
        if (error instanceof DevT3Error) return null
        throw error
      })
      if (deps.destination && found?.thread.threadId !== deps.destination.threadId) continue
      if (!found || found.thread.movedTo || !found.thread.worktreePath
        || !canAdoptThreadModel(writer, proj, found.thread)) continue
      if (await db.devThreadLink.count({
        where: { environmentId: row.id, threadId: found.thread.threadId, id: { not: link.id } },
      })) continue
      candidates.push({
        env: { id: row.id, instanceId: row.instanceId, machineId: row.machineId },
        route: proj,
        client: remote.client,
        credentialDigest: remote.credentialDigest,
        page: found,
      })
      if (candidates.length > 1) return null
    }
  }
  if (candidates.length !== 1) return null
  const chosen = candidates[0]!
  const { thread } = chosen.page
  const turns = await adoptedTurns(db, chosen.client, writer, link.projectId, chosen.page)
  const choice: Choice = {
    choiceId: devT3ChoiceId(choiceScope(chosen.route, encryption), thread.providerInstanceId),
    model: thread.model,
    options: [],
  }
  const matchedRun = chosen.page.recentRuns?.find(run => run.runId === thread.latestRunId
    && run.providerInstanceId === thread.providerInstanceId && run.model === thread.model)
  const rebound = await rebindTicketSession(db, writer, link, readRoutes, encryption, ownerUserId, {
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
  })
  return { ...rebound, route: chosen.route, client: chosen.client, credentialDigest: chosen.credentialDigest,
    page: chosen.page, env: chosen.env }
}
