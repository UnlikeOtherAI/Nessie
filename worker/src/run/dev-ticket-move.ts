import type { DevThreadLink, Prisma, PrismaClient } from '@prisma/client'
import {
  allowsExternalTicketLaunch, interruptPausedDevThreads, readDevAgentCapacity, verifiedDevEnvironmentMachine,
} from '@nessie/executor-manage'
import {
  DevT3Error, DevT3Refusal, devT3Connection, linkedDevInterrupt, publicThreadUrl, t3RunObservation,
  t3State, t3TurnBusy, type DevT3Client,
} from '@nessie/mcp-manage'
import { DevPlacementSchema, DevPlatformSchema } from '@nessie/schemas'
import { z } from 'zod'
import { authorizeDevThread } from './dev-thread-authority.js'
import { outgoingTicketLineage } from './dev-ticket-audience.js'
import { selectionsMatch } from './dev-ticket-config.js'
import { coordinationSession } from './dev-ticket-coordination.js'
import { adoptedTurns, rebindTicketSession, sameRepository } from './dev-ticket-handoff.js'
import { monitorProvider } from './dev-ticket-placement.js'
import { digest, matchingProjects, verifyChoice, writerSelection, type WorkspaceReader } from './dev-ticket-workspace.js'
import { currentWriter, pullRequestMarker, type TicketWriter } from './dev-ticket-writer.js'
import { actorContextInTeam } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

type SelectionOption = { id: string; value: string | boolean }
const field = z.string().min(1).max(200)
const labels = z.array(z.string().regex(/^[\w.+@/-]{1,80}$/)).max(64)
const moveArgs = z.object({
  sessionId: z.string().uuid(),
  requestKey: z.string().uuid(),
  environmentId: z.string().uuid(),
  t3ProjectId: field,
  modelSelection: writerSelection,
  selectionReason: z.string().trim().min(1).max(300),
  message: z.string().trim().min(1).max(20_000).optional(),
  platform: DevPlatformSchema.optional(),
  requires: labels.default([]),
}).strict()

async function stoppedCheckoutOnTarget(
  db: PrismaClient,
  at: { taskId: string; branch: string; generation: number; machineId: string; t3ProjectId: string; id: string },
) {
  const [row] = await db.$queryRaw<{ worktree: string | null }[]>`
    SELECT worktree FROM dev_ticket_writers WHERE task_id = ${at.taskId}::uuid AND generation = ${at.generation}
      AND branch = ${at.branch} AND machine_id = ${at.machineId}::uuid AND source = 't3' AND released_at IS NOT NULL
      AND session_id IS NOT NULL AND worktree IS NOT NULL AND intent->>'t3ProjectId' = ${at.t3ProjectId}
      AND id IS DISTINCT FROM ${at.id}::uuid
    ORDER BY created_at DESC, id LIMIT 1`
  return row?.worktree ?? undefined
}

async function archiveQuietly(client: DevT3Client | null, threadId: string | null, writerId: string) {
  if (!client || !threadId) return
  try {
    const page = await client.read(threadId, { limit: 1 }, 50)
    if (page.thread.archived) return
    if (page.thread.activeRunId) {
      await client.interrupt(threadId, writerId + '/moved/' + page.thread.activeRunId, 5000).catch(() => undefined)
    }
    await client.archive(threadId, 5000).catch(() => undefined)
  } catch { /* Source computer may be offline or already archived after handoff. */ }
}

/**
 * Move an active stock ticket session to another granted Computer and switch
 * its provider/model. Adopts an already handed-off thread on the destination
 * when present; otherwise transfers on the pushed branch `origin/<branch>`.
 */
export async function moveTicketThread(
  ctx: BuiltinToolRuntimeContext,
  writer: TicketWriter,
  link: DevThreadLink,
  sourceAuth: Awaited<ReturnType<typeof authorizeDevThread>>,
  args: unknown,
  connect: typeof devT3Connection,
  readRoutes: WorkspaceReader,
) {
  const input = moveArgs.parse(args)
  const { prisma, mcpSecrets, executorCommandEncryptionSecret: ring } = ctx
  if (!mcpSecrets || !ring || !link.threadId) throw new Error('Ticket session move is unavailable.')
  const moveDigest = digest(input)
  const priorTurn = await prisma.devTicketTurn.findUnique({
    where: { writerId_requestKey: { writerId: writer.id, requestKey: input.requestKey } },
  })
  if (priorTurn) {
    if (priorTurn.digest !== moveDigest || !priorTurn.receipt) throw new Error('Move key belongs to another request.')
    const receipt = { ...priorTurn.receipt as Record<string, unknown> }
    delete receipt.audience
    return receipt
  }
  if (writer.workUnitId) throw new Error('Workflow work unit sessions stay on their assigned Computer.')
  if (writer.pendingTurn) throw new Error('Reconcile the pending T3 turn before moving the session.')
  if ((await coordinationSession(prisma, writer))?.kind === 'session') {
    throw new Error('Coordinated ticket sessions cannot be moved while coordination is open.')
  }
  if (input.environmentId === link.environmentId) {
    throw new Error('Choose a different Computer environment to move the session, or use dev_thread_configure to change its provider or model in place.')
  }
  const sourceRoute = await currentWriter(prisma, writer, link, readRoutes)
  if (sourceRoute.isolation !== 'stock') {
    throw new Error('Isolated ticket workspaces cannot be moved with dev_thread_move.')
  }
  const audience = await outgoingTicketLineage({
    prisma, organizationId: sourceAuth.organizationId, teamId: sourceAuth.teamId,
    projectId: link.projectId, selfAgentId: ctx.agentId,
  }, ctx.consumedSources)
  const targetAuth = await authorizeDevThread(ctx, input.environmentId, link.taskId)
  if (targetAuth.teamId !== link.teamId || targetAuth.projectId !== link.projectId
    || targetAuth.workId !== writer.workId || !targetAuth.env.machineId) {
    throw new Error('Target Computer is not authorised for this ticket session.')
  }
  const verifiedMachine = await verifiedDevEnvironmentMachine(
    prisma, { organizationId: targetAuth.organizationId, teamId: targetAuth.teamId },
    targetAuth.env.instanceId, targetAuth.env.machineId,
  )
  if (!verifiedMachine || verifiedMachine !== targetAuth.env.machineId) {
    throw new Error('Target Computer host is not verified.')
  }
  if (!await allowsExternalTicketLaunch(prisma, link.projectId, input.environmentId,
    targetAuth.env.machineId, sourceRoute.repository)) {
    throw new Error('Target Computer is not allowed for this repository.')
  }
  const routes = await readRoutes(writer)
  const baseTargetRoute = routes.find(r => r.isolation === 'stock' && r.environmentId === input.environmentId
    && r.machineId === targetAuth.env.machineId && sameRepository(r.repository, sourceRoute.repository))
  if (!baseTargetRoute) throw new Error('Target Computer has no approved workspace for this repository.')
  const placement = DevPlacementSchema.parse(await prisma.devTicketPlacement.findUnique({
    where: { taskId: link.taskId }, select: { platform: true, pinnedMachineId: true },
  }) ?? { platform: null, pinnedMachineId: null })
  const [machine] = await readDevAgentCapacity(
    prisma, ring, actorContextInTeam(ctx.actorContext, targetAuth.teamId), ctx.agentId, new Date(),
    [targetAuth.env.machineId], placement, [],
  )
  if (!machine) throw new Error('No authorised Computer for the target workspace.')
  const sameMachine = targetAuth.env.machineId === writer.machineId
  if (!machine.now.sessions.available && !(sameMachine && machine.now.sessions.reason === 'slots_full')) {
    throw new Error(machine.now.sessions.reason ?? 'no_machine')
  }
  if (input.platform && input.platform !== machine.platform
    || input.requires.some(dep => !baseTargetRoute.installed.includes(dep))) {
    throw new Error('Required platform or tools unavailable on the target Computer.')
  }
  const targetRemote = await connect(prisma, mcpSecrets.resolver, targetAuth.organizationId,
    targetAuth.env.instanceId, targetAuth.triggerId)
  const matchedProjects = await matchingProjects(baseTargetRoute, targetRemote.client, [input.t3ProjectId])
  const targetRoute = matchedProjects[0]
  if (matchedProjects.length !== 1 || !targetRoute) {
    throw new Error('Target T3 project does not match the approved repository.')
  }
  const selected = await verifyChoice(targetRoute, targetRemote.client, {
    environmentId: input.environmentId,
    t3ProjectId: input.t3ProjectId,
    selectionReason: input.selectionReason,
  }, input.modelSelection, ring)
  const sourceRemote = await connect(prisma, mcpSecrets.resolver, sourceAuth.organizationId,
    sourceAuth.env.instanceId, sourceAuth.triggerId).catch(() => null)
  const oldThreadId = link.threadId
  const existingOnTarget = await targetRemote.client.findBranch(input.t3ProjectId, writer.branch)
  const targetAlreadyLinked = existingOnTarget
    ? await prisma.devThreadLink.count({
      where: { environmentId: input.environmentId, threadId: existingOnTarget.thread.threadId, id: { not: link.id } },
    }) > 0
    : false
  if (existingOnTarget && existingOnTarget.thread.worktreePath && !targetAlreadyLinked) {
    let configuredSelection = {
      instanceId: existingOnTarget.thread.providerInstanceId,
      model: existingOnTarget.thread.model,
      options: [] as SelectionOption[],
    }
    const providerOrModelDiffers = existingOnTarget.thread.providerInstanceId !== selected.modelSelection.instanceId
      || existingOnTarget.thread.model !== selected.modelSelection.model
    const busyOnTarget = t3TurnBusy(existingOnTarget.thread)
    if (providerOrModelDiffers || (!busyOnTarget && selected.modelSelection.options.length > 0)) {
      if (busyOnTarget) {
        throw new Error('The handed-off session on the target Computer is busy. Wait for its turn to finish before changing its provider or model.')
      }
      const updated = await targetRemote.client.configure(existingOnTarget.thread.threadId, selected.modelSelection)
      if (!selectionsMatch(updated.modelSelection, selected.modelSelection)) {
        throw new Error('T3 did not accept the requested provider or model configuration on the target Computer.')
      }
      configuredSelection = updated.modelSelection
    }
    const turns = await adoptedTurns(prisma, targetRemote.client, writer, link.projectId, existingOnTarget)
    const targetHistory = input.message
      ? await targetRemote.client.read(existingOnTarget.thread.threadId,
        { limit: 20, beforePosition: Number.MAX_SAFE_INTEGER }, 200)
      : null
    const alreadyDelivered = Boolean(input.message && targetHistory?.items.some(item =>
      item.type === 'user_message' && item.text && (item.text === input.message
        || item.text.startsWith(input.message + '\n\nNessie continues'))))
    let lastRunId = existingOnTarget.thread.latestRunId ?? null
    let nextState = t3State(existingOnTarget.thread.status)
    const moveResult = {
      sessionId: link.id,
      environmentId: input.environmentId,
      t3ProjectId: input.t3ProjectId,
      mode: 'adopted' as const,
      state: nextState,
      choice: input.modelSelection,
      configured: { model: configuredSelection.model, options: configuredSelection.options },
    }
    if (input.message && !alreadyDelivered) {
      const sent = await targetRemote.client.send(
        existingOnTarget.thread.threadId, input.message, link.id + '/move/' + input.requestKey,
      )
      lastRunId = sent.runId
      nextState = t3State(sent.status)
      moveResult.state = nextState
      turns.push({
        writerId: writer.id, requestKey: input.requestKey, digest: moveDigest,
        runId: sent.runId, receipt: { ...moveResult, audience },
      })
    } else {
      turns.push({
        writerId: writer.id, requestKey: input.requestKey, digest: moveDigest,
        runId: 'move:' + input.requestKey, receipt: moveResult,
      })
    }
    await rebindTicketSession(prisma, writer, link, readRoutes, ring, targetAuth.ownerUserId, {
      env: { id: input.environmentId, instanceId: targetAuth.env.instanceId, machineId: targetAuth.env.machineId },
      route: targetRoute, credentialDigest: targetRemote.credentialDigest,
      threadId: existingOnTarget.thread.threadId, worktree: existingOnTarget.thread.worktreePath,
      lastRunId, configured: configuredSelection, choice: input.modelSelection,
      family: monitorProvider(selected.driver), effort: selected.effort, checkedAt: selected.checkedAt,
      reason: input.selectionReason, state: nextState, openUrl: publicThreadUrl(existingOnTarget.thread.link), turns,
    })
    await archiveQuietly(sourceRemote?.client ?? null, oldThreadId, writer.id)
    await interruptPausedDevThreads(prisma, targetAuth.env.machineId,
      linkedDevInterrupt(prisma, mcpSecrets.resolver, connect), ctx.humanAuthorityAdmission)
    return moveResult
  }

  // Transfer mode: refuse while the source turn is active so uncommitted edits are not silently lost.
  if (sourceRemote && sourceRemote.credentialDigest === link.credentialDigest) {
    const sourcePage = await sourceRemote.client.read(oldThreadId, { limit: 1 }, 50).catch(error => {
      if (error instanceof DevT3Error || (error instanceof DevT3Refusal && error.code === 'thread_not_found')) return null
      throw error
    })
    if (sourcePage && !sourcePage.thread.archived && !sourcePage.thread.settled && t3TurnBusy(sourcePage.thread)) {
      throw new Error('Wait for the current T3 turn on the source Computer to finish, or interrupt it with '
        + 'dev_thread_interrupt, before moving the session. Make sure all work is committed and pushed to '
        + writer.branch + ' first.')
    }
  }
  const continuation = (input.message ?? ('Continue working on this ticket on branch ' + writer.branch
    + '. Read git status and git log first to inspect the pushed commits from the previous Computer.'))
    + '\n\nNessie continues this ticket on branch ' + writer.branch + ' and publishes only that one. '
    + 'Commit and push there, and do not create or switch to another branch.'
    + '\n\nIf you open the pull request yourself, keep this line in its description, on its own. '
    + 'Nessie recognises the pull request by it:\n' + pullRequestMarker(writer)
  if (continuation.length > 19_700) throw new Error('Shorten the move message to 19,000 characters.')
  const stopped = await stoppedCheckoutOnTarget(prisma, {
    taskId: link.taskId, branch: writer.branch, generation: writer.generation,
    machineId: targetAuth.env.machineId, t3ProjectId: input.t3ProjectId, id: writer.id,
  })
  const launch = (workspaceStrategy: Parameters<DevT3Client['launch']>[0]['workspaceStrategy']) =>
    targetRemote.client.launch({
      clientRequestId: link.id + '/move/' + input.requestKey,
      title: writer.intent.threadTitle ?? link.title,
      projectId: input.t3ProjectId,
      message: continuation,
      modelSelection: selected.modelSelection,
      workspaceStrategy,
    })
  const fromBranch = {
    type: 'worktree', baseRef: 'origin/' + writer.branch, branch: writer.branch, startFromOrigin: true,
  } as const
  let launched: Awaited<ReturnType<DevT3Client['launch']>>
  try {
    launched = await (stopped
      ? launch({ type: 'existing_worktree', worktreePath: stopped, branch: writer.branch }).catch(error => {
        if (error instanceof DevT3Refusal && error.code === 'invalid_request') return launch(fromBranch)
        throw error
      })
      : launch(fromBranch))
  } catch (error) {
    if (error instanceof DevT3Refusal && error.code === 'invalid_request') {
      throw new Error('Could not start the session on the target Computer from origin/' + writer.branch
        + '. Have the current session commit and push ' + writer.branch
        + ' first (or call t3_thread_handoff to move uncommitted edits), then retry dev_thread_move.')
    }
    throw error
  }
  const configured = { ...launched.modelSelection, options: launched.modelSelection.options ?? [] }
  if (!selectionsMatch(configured, selected.modelSelection)) {
    await archiveQuietly(targetRemote.client, launched.threadId, writer.id)
    throw new Error('T3 did not accept the requested provider or model configuration on the target Computer.')
  }
  const nextState = t3State(launched.status ?? 'idle')
  const moveResult = {
    sessionId: link.id,
    environmentId: input.environmentId,
    t3ProjectId: input.t3ProjectId,
    mode: 'transferred' as const,
    state: nextState,
    choice: input.modelSelection,
    configured: { model: configured.model, options: configured.options },
    observed: t3RunObservation(launched),
  }
  const turns: Prisma.DevTicketTurnCreateManyInput[] = [{
    writerId: writer.id, requestKey: input.requestKey, digest: moveDigest,
    runId: launched.runId ?? ('move:' + input.requestKey), receipt: { ...moveResult, audience },
  }]
  try {
    await rebindTicketSession(prisma, writer, link, readRoutes, ring, targetAuth.ownerUserId, {
      env: { id: input.environmentId, instanceId: targetAuth.env.instanceId, machineId: targetAuth.env.machineId },
      route: targetRoute, credentialDigest: targetRemote.credentialDigest,
      threadId: launched.threadId, worktree: null, lastRunId: launched.runId, configured,
      choice: input.modelSelection, family: monitorProvider(selected.driver), effort: selected.effort,
      checkedAt: selected.checkedAt, reason: input.selectionReason, state: nextState,
      openUrl: publicThreadUrl(launched.link), turns,
    })
  } catch (error) {
    await archiveQuietly(targetRemote.client, launched.threadId, writer.id)
    throw error
  }
  await archiveQuietly(sourceRemote?.client ?? null, oldThreadId, writer.id)
  await interruptPausedDevThreads(prisma, targetAuth.env.machineId,
    linkedDevInterrupt(prisma, mcpSecrets.resolver, connect), ctx.humanAuthorityAdmission)
  return moveResult
}
