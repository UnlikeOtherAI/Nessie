import { isWorkflowBranch, t3SessionTitle, ticketKey } from '@nessie/schemas'
import { DevT3Refusal, isTicketAudienceLineage, t3RunObservation } from '@nessie/mcp-manage'
import { inspectPreviousLaunch } from './dev-ticket-restart.js'
import {
  discoverAndRecordStockPull, latestTicketWriter, publisher, verifiedTransfer,
} from './dev-ticket-pull-request.js'
import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import { isDeepStrictEqual } from 'node:util'
import { allowsExternalTicketLaunch, interruptPausedDevThreads, reserveDevThread, reserveTicketWriter, sameWriterFence,
  ticketWriterFence, lockT3PhysicalThread } from '@nessie/executor-manage'
import { devT3Connection, linkedDevInterrupt, publicThreadUrl, t3State } from '@nessie/mcp-manage'
import { authorizeDevThread } from './dev-thread-authority.js'
import { monitorProvider, planTicketLaunch } from './dev-ticket-placement.js'
import { digest, matchingProjects, startArgs, ticketWorkspaces, type WorkspaceReader } from './dev-ticket-workspace.js'
import { currentWriter, launchGrant, pullRequestMarker, readWriter, type LaunchIntent } from './dev-ticket-writer.js'
import { outgoingTicketLineage } from './dev-ticket-audience.js'
import { coordinationScope, registerCoordination, retireCoordination, readTicketSpecialistSources } from './dev-ticket-coordination.js'
import {
  prepareEnrichedCodingSessionStartTask,
  recordSessionCorrectionsInjected,
} from './execute/session-corrections.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

export async function launchTicketThread(ctx: BuiltinToolRuntimeContext, args: unknown, connect = devT3Connection,
  readRoutes: WorkspaceReader = ticketWorkspaces(ctx.prisma), host = publisher) {
  const input = startArgs.parse(args)
  const { prisma, mcpSecrets, executorCommandEncryptionSecret: ring } = ctx
  const { environmentId, taskId, requestKey } = input
  const auth = await authorizeDevThread(ctx, environmentId, taskId)
  const { organizationId, teamId, projectId, env, workId } = auth
  if (!workId || !mcpSecrets || !ring) throw new Error('A live ticket assignment is required.')
  if (!await allowsExternalTicketLaunch(prisma, projectId, environmentId)) throw new Error('Ticket authority changed.')
  const sourceIds = input.sourceDelegationIds ?? []
  if (!input.coordination && sourceIds.length) throw new Error('Specialist sources require a coordinated ticket session.')
  // Project-only guidance preserves the strict ticket writer audience fence
  // (`isTicketAudienceLineage`) and applies to both direct and coordinated starts.
  const launchScope = {
    agentId: ctx.agentId,
    channelId: ctx.channel.id,
    includeTeamScope: false,
    organizationId,
    projectId,
    requesterUserId: ctx.run.originatingUserId ?? null,
    runId: ctx.run.id,
    sessionId: ctx.run.threadId,
    teamId,
  }
  // Reserve headroom for the branch/policy/stopped launchSuffix inside the 19,700-char cap.
  const preparedLaunch = await prepareEnrichedCodingSessionStartTask(
    ctx.memoryCaptureConfig?.pool,
    launchScope,
    input.message,
    prisma,
    ctx.consumedSources,
    18_200,
  )
  const lineage = await outgoingTicketLineage(
    { prisma, organizationId, teamId, projectId, selfAgentId: ctx.agentId }, ctx.consumedSources, sourceIds,
  )
  const fence = await ticketWriterFence(prisma, workId)
  if (!fence || fence.agentId !== ctx.agentId || fence.teamId !== teamId || fence.projectId !== projectId
    || fence.taskId !== taskId || fence.organizationId !== organizationId) throw new Error('Ticket authority changed.')
  const request = { environmentId, taskId, requestKey }
  const requestDigest = digest({ ...input, observedAt: null })
  const snapshot = () => prisma.$transaction(async tx => {
    const [found] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM dev_thread_links
      WHERE environment_id = ${environmentId}::uuid AND task_id = ${taskId}::uuid
        AND request_key = ${requestKey}::uuid FOR SHARE`
    if (!found) return null
    const prior = await tx.devThreadLink.findUniqueOrThrow({ where: { id: found.id } })
    if (prior.requestDigest !== requestDigest) throw new Error('Launch key belongs to another request.')
    const original = await readWriter(tx, prior.id)
    if (!original || !sameWriterFence(original, fence)) throw new Error('Stale ticket writer.')
    await currentWriter(tx, original, prior, readRoutes)
    if (prior.state === 'failed') throw new Error('The original T3 writer failed. Reconcile that session.')
    return { prior, original }
  })
  const { prior, original } = await snapshot() ?? {}
  if (original && !prior?.threadId && !input.coordination
    && !isTicketAudienceLineage(original.intent.launchLineage, projectId)) {
    throw new Error('The unresolved launch has no shareable brief receipt.')
  }
  const routes = await readRoutes(fence)
  const matches = []
  for (const r of routes.filter(r => r.environmentId === environmentId && r.machineId === env.machineId)) {
    if (!await allowsExternalTicketLaunch(prisma, projectId, environmentId, r.machineId, r.repository)) continue
    if (r.isolation === 'stock') {
      const remote = await connect(prisma, mcpSecrets.resolver, organizationId, env.instanceId, auth.triggerId)
      matches.push(...await matchingProjects(r, remote.client, [input.t3ProjectId]))
    } else if (r.t3ProjectId === input.t3ProjectId) matches.push(r)
  }
  const route = matches[0]
  if (matches.length !== 1 || !route) throw new Error('Choose one approved, isolated ticket workspace.')
  if (prior?.threadId && original) return { sessionId: prior.id, state: prior.state, choice: original.intent.choice,
    ...launchEvidence(original) }
  const grant = await launchGrant(prisma, fence, env.instanceId)
  const defaultBranch = 'nessie/' + taskId + '/' + workId
  const priorWriter = !prior && !input.workUnitId
    ? await latestTicketWriter(prisma, taskId, fence.generation, defaultBranch) : undefined
  let precheckedStock: 'none' | 'found' | undefined
  if (priorWriter && priorWriter.machineId === route.machineId && !priorWriter.prNumber) {
    const found = await discoverAndRecordStockPull(prisma, route, priorWriter, workId, defaultBranch, host)
    precheckedStock = found ? 'found' : 'none'
  }
  // A local-only prior writer with no verified PR can only continue on its original Computer.
  // Keep peer routes for shared quota readings while suppressing cross-Computer redirects.
  const pinnedToMachine = !!priorWriter && priorWriter.machineId === route.machineId
    && !priorWriter.prNumber && precheckedStock !== 'found'
  const plan = await planTicketLaunch(ctx, original ? { ...input, modelSelection: original.intent.choice,
    alternatives: [] } : input, route,
      [route, ...routes.filter(r => r.environmentId !== environmentId)], connect, !!prior,
      undefined, false, pinnedToMachine)
  if (prior && prior.credentialDigest !== plan.credentialDigest) throw new Error('The unresolved launch belongs to an earlier sign-in.')
  const sealedStart = encryptWithKeyRing(toEncryptionKeyRing(ring),
    AT_REST_SECRET_PURPOSE.executorCommand, JSON.stringify(input))
  const canonicalRepository = route.repository.host.toLowerCase() + '/' + route.repository.repositoryId
  let branch = 'nessie/' + taskId + '/' + workId
  if (input.workUnitId) {
    const assignment = await prisma.agentTicketWork.findUniqueOrThrow({
      where: { id: workId }, select: { startedByUserId: true },
    })
    if (!assignment.startedByUserId) throw new Error('Workflow assignment needs a responsible person.')
    const unit = await prisma.workUnit.findFirst({ where: {
      id: input.workUnitId, repository: canonicalRepository,
      OR: [{ workspace: '' }, { workspace: input.t3ProjectId }],
      run: { taskId, delegatedActorId: assignment.startedByUserId, status: { in: ['running', 'waiting'] },
        installation: { revokedAt: null }, revision: { definition: { organizationId, teamId } } },
    } })
    if (!unit || unit.branch === route.repository.base || !isWorkflowBranch(unit.branch))
      throw new Error('The work unit no longer targets a valid ticket branch and workspace.')
    const [request] = await prisma.$queryRaw<{ choices: { model: string; effort: string }[] }[]>`
      SELECT choices FROM workflow_writer_requests WHERE work_unit_id = ${unit.id}::uuid
        AND request_key = ${requestKey}::uuid`
    const supplied = [input.modelSelection, ...input.alternatives]
    const index = supplied.findIndex(
      (choice) => choice.choiceId === plan.choice.choiceId && choice.model === plan.choice.model,
    )
    const expected = request?.choices[index]
      if (
        !request || !expected || !original && (
          index !== plan.exhausted.length || supplied.length !== request.choices.length ||
          supplied.some((choice, i) =>
            request.choices[i]?.model !== 'inherit' && choice.model !== request.choices[i]?.model) ||
          expected.effort !== 'inherit' && expected.effort !== plan.checked.effort
        )
      )
      throw new Error('Workflow writer choice or quota receipt changed.')
    branch = unit.branch
  }
  const previous = !prior && !input.workUnitId && route.isolation === 'stock'
    ? await inspectPreviousLaunch(ctx, { taskId, workId, branch, route, readRoutes, connect }) : null
  const transfer = await verifiedTransfer(prisma, route, taskId, workId, fence.generation, branch,
    host, { skipStockDiscovery: !!prior || precheckedStock === 'none' })
    .catch(async error => {
      if (!previous?.verify) throw error
      return previous.verify().catch(() => { throw error })
    })
  if (transfer && 'readOnly' in transfer) return transfer
  if (previous) await previous.guard()
  const stopped = await stoppedCheckout(prisma, { taskId, branch,
    generation: fence.generation, machineId: route.machineId, t3ProjectId: input.t3ProjectId, id: prior?.id })
  const launchSuffix = '\n\nNessie made the branch ' + branch + ' for this ticket and publishes '
    + 'only that one. Commit and push there, and do not create or switch to another branch. If the work builds on '
    + 'another branch, merge that branch in.' + (route.isolation === 'stock'
      ? ' Keep your branch current with origin/' + route.repository.base + '. Resolve conflicts there, push, rerun '
        + 'checks and get independent review of the updated head. Use one Neon high reviewer unless rules specify '
        + 'otherwise. After three rounds the CTO decides on further focused reviews of fixes and regressions. Do not '
        + 'ask the user because of the count. An API ticket comment cannot wake the CTO. For an engineering '
        + 'decision use a structured T3 question with the revision and options. If unavailable, finish independent '
        + 'checks and end your turn with the question and revision. Do not poll or assume consent. '
        + 'Respect hard limits and budgets. Batch edits and targeted checks. Save the full suite for final verification. '
        + 'Updating your branch does not merge the PR. '
        + 'When the ticket and repository authorize it, merge your own PR once checks, Evals and review pass. '
        + 'Respect holds and explicit no-merge rules. Report the PR, reviewed head and merge commit.' : '') + (stopped
    ? '\n\nAn earlier session of this ticket was stopped. You work in '
      + 'its worktree, on its branch. Read git status and the log first: unfinished work may be uncommitted. '
      + 'If the branch was pushed, fetch it and catch up. Keep what is usable.' : '')
  const launchMessage = preparedLaunch.message + launchSuffix
  if (launchMessage.length > 19_700) {
    throw new Error(`Shorten the brief to ${Math.max(0, 19_700 - launchSuffix.length)} characters.`)
  }
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId },
    select: { number: true, project: { select: { name: true, abbreviation: true } } } })
  if (!task.project) throw new Error('Ticket authority changed.')
  const intent: LaunchIntent = {
    threadTitle: t3SessionTitle({ project: task.project.name, task: input.title,
      ticketKey: ticketKey(task.project.abbreviation, task.number) }),
    family: monitorProvider(plan.checked.driver), sealedStart, transfer, grant,
    policy: digest(route), launchLineage: lineage,
    instanceId: env.instanceId, environmentId,
    t3ProjectId: input.t3ProjectId, repository: route.repository, choice: plan.choice, exhausted: plan.exhausted,
    checkedAt: plan.checked.checkedAt, reason: input.selectionReason, effort: plan.checked.effort,
    provider: plan.checked.modelSelection.instanceId }
  const reserved = await reserveDevThread(prisma, ring,
    { id: env.id, organizationId, teamId, instanceId: env.instanceId }, auth.ownerUserId,
    { ...request, organizationId, teamId, projectId, runId: ctx.run.id, agentId: ctx.agentId, role: input.role,
      title: input.title, remoteProjectId: input.t3ProjectId, requestDigest, credentialDigest: plan.credentialDigest },
    async (tx, id, machineId) => {
      if (machineId !== route.machineId || !await reserveTicketWriter(tx, { ...fence, id, source: 't3',
        machineId, requestKey, branch, intent, transfer, canonicalRepository, workUnitId: input.workUnitId })) throw new Error('This ticket already has a writer. Reconcile the original session.')
      if (input.coordination) {
        await readTicketSpecialistSources(tx, fence, sourceIds, true)
        await registerCoordination(tx, coordinationScope({ ...fence, id }), ctx.run.id,
          input.coordination, ring, launchMessage, lineage)
      }
    })
  // A retry observing another dispatch cannot release its reservation.
  let firstDispatch = false
  try {
    const savedRequest = await snapshot()
    if (!savedRequest || reserved.id !== savedRequest.prior.id) throw new Error('Missing T3 launch receipt.')
    const { prior: link, original: writer } = savedRequest
    if (!isDeepStrictEqual(writer.intent.choice, plan.choice) || writer.intent.provider !== intent.provider
      || !isDeepStrictEqual(writer.intent.transfer, transfer) || writer.intent.policy !== intent.policy
      || link.credentialDigest !== plan.credentialDigest) {
      throw new Error('Conflicting T3 launch receipt.')
    }
    if (!link.threadId) {
      await authorizeDevThread(ctx, environmentId, taskId)
      ctx.signal?.throwIfAborted()
      firstDispatch = !!await prisma.$executeRaw`UPDATE dev_ticket_writers SET dispatched_at = now()
        WHERE id = ${link.id}::uuid AND dispatched_at IS NULL AND withdrawn_at IS NULL AND released_at IS NULL`
      if (!firstDispatch) {
        const replay = await snapshot()
        if (!replay) throw new Error('Missing T3 launch receipt.')
        if (replay.prior.threadId) return { sessionId: link.id, state: replay.prior.state,
          choice: replay.original.intent.choice, ...launchEvidence(replay.original) }
      }
      if (!await allowsExternalTicketLaunch(prisma, projectId, environmentId, route.machineId, route.repository)) {
        throw new Error('Ticket authority changed.')
      }
      // The line names this reservation, so it joins the message once that exists.
      const message = launchMessage + (route.isolation === 'stock' ? '\n\nIf you open the pull request yourself, keep '
        + 'this line in its description, on its own. Nessie recognises the pull request by it:\n'
        + pullRequestMarker(writer) : '')
      const start = (workspaceStrategy: Parameters<typeof plan.client.launch>[0]['workspaceStrategy']) =>
        plan.client.launch({ clientRequestId: link.id, ...(input.coordination ? {} : { message }),
          title: writer.intent.threadTitle ?? input.title,
          projectId: input.t3ProjectId, modelSelection: plan.checked.modelSelection, workspaceStrategy })
      const fresh = { type: 'worktree', baseRef: transfer?.head ?? 'origin/' + route.repository.base,
        branch, startFromOrigin: !transfer } as const
      // T3 refuses a new worktree on a branch that exists, and the stopped session's branch does.
      const sent = await (stopped ? start({ type: 'existing_worktree', worktreePath: stopped, branch }).catch(error => {
        // The person removed that worktree in T3 Code.
        if (error instanceof DevT3Refusal && error.code === 'invalid_request') return start(fresh)
        throw error
      }) : start(fresh))
      const configured = { ...sent.modelSelection, options: sent.modelSelection.options ?? [] }
      const ordered = (options: typeof configured.options) =>
        [...options].sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1)
      const exact = isDeepStrictEqual({ ...configured, options: ordered(configured.options) },
        { ...plan.checked.modelSelection, options: ordered(plan.checked.modelSelection.options) })
      const firstObservation = sent.observed.executedModel === 'unknown' && sent.observed.effort === 'unknown'
        ? null : JSON.stringify({ ...sent.observed, runId: sent.runId })
      // Capture identity even when access changed in flight. Only cleanup can use such a receipt.
      await prisma.$transaction(async tx => {
        await lockT3PhysicalThread(tx, sent.threadId)
        const changed = await tx.devThreadLink.updateMany({ where: { id: link.id, threadId: null, state: { not: 'closed' } }, data: {
          threadId: sent.threadId, pauseAttemptAt: null, state: exact ? t3State(sent.status ?? 'idle') : 'failed',
          openUrl: publicThreadUrl(sent.link), provider: configured.instanceId, model: configured.model,
          ...(input.projectGroup === false ? { groupState: { choice: 'none' } } : {}) } })
        if (changed.count && exact && sent.runId) await tx.devTicketTurn.create({ data: {
          writerId: link.id, requestKey, digest: requestDigest, runId: sent.runId,
          receipt: { launch: true, audience: writer.intent.launchLineage ?? lineage },
        } })
        if (changed.count) await tx.$executeRaw`UPDATE dev_ticket_writers SET session_id = ${sent.threadId},
          intent = intent - 'sealedStart' - 'launchLineage',
          last_run_id = ${sent.runId}, configured = ${JSON.stringify(configured)}::jsonb,
          observed = ${firstObservation}::jsonb WHERE id = ${link.id}::uuid`
      })
      const saved = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
      if (saved.threadId !== sent.threadId) throw new Error('Conflicting T3 launch receipt.')
      try {
        if (!exact || input.coordination && sent.runId) throw new Error('T3 did not accept the reserved writer configuration.')
        await authorizeDevThread(ctx, environmentId, taskId)
        await currentWriter(prisma, { ...writer, sessionId: sent.threadId, lastRunId: sent.runId }, saved, readRoutes)
      } catch (error) {
        await prisma.$executeRaw`UPDATE dev_ticket_writers SET withdrawn_at = now() WHERE id = ${link.id}::uuid`
        await plan.client.interrupt(sent.threadId, link.id + '/withdrawn').catch(() => undefined)
        throw error
      }
      await interruptPausedDevThreads(prisma, route.machineId, linkedDevInterrupt(prisma, mcpSecrets.resolver, connect),
        ctx.humanAuthorityAdmission)
      if (preparedLaunch.deliveredCorrections.length > 0) {
        await recordSessionCorrectionsInjected(
          ctx.memoryCaptureConfig?.pool,
          launchScope,
          preparedLaunch.deliveredCorrections,
        )
      }
      return { sessionId: link.id, state: saved.state, choice: plan.choice,
        configured: { model: configured.model, options: configured.options }, observed: sent.observed }
    }
    return { sessionId: link.id, state: link.state, choice: plan.choice, ...launchEvidence(writer) }
  } catch (error) {
    const refused = firstDispatch && error instanceof DevT3Refusal
    await prisma.$transaction(async tx => {
      const released = await tx.$executeRaw`UPDATE dev_ticket_writers SET withdrawn_at = now(), released_at = now(),
        no_work = true, intent = intent - 'sealedStart' WHERE id = ${reserved.id}::uuid AND session_id IS NULL
        AND released_at IS NULL AND (dispatched_at IS NULL OR ${refused})`
      if (released) {
        await retireCoordination(tx, reserved.id)
        await tx.devThreadLink.updateMany({ where: { id: reserved.id, threadId: null }, data: { state: 'failed' } })
      }
    })
    throw error
  }
}

/** The worktree a stopped session of this ticket left on the same Computer. One branch has one worktree there. */
async function stoppedCheckout(db: BuiltinToolRuntimeContext['prisma'], at: { taskId: string; branch: string
  generation: number; machineId: string; t3ProjectId: string; id?: string }) {
  const [row] = await db.$queryRaw<{ worktree: string | null }[]>`
    SELECT worktree FROM dev_ticket_writers WHERE task_id = ${at.taskId}::uuid AND generation = ${at.generation}
      AND branch = ${at.branch} AND machine_id = ${at.machineId}::uuid AND source = 't3' AND released_at IS NOT NULL
      AND session_id IS NOT NULL AND worktree IS NOT NULL AND intent->>'t3ProjectId' = ${at.t3ProjectId}
      AND id IS DISTINCT FROM ${at.id ?? null}::uuid
    ORDER BY created_at DESC, id LIMIT 1`
  return row?.worktree ?? undefined
}

export function launchEvidence(writer: NonNullable<Awaited<ReturnType<typeof readWriter>>>) {
  const raw = writer.observed && typeof writer.observed === 'object'
    ? writer.observed as { executedModel?: unknown; effort?: unknown } : null
  // Older rows stored the requested model as observation. The new field is
  // the evidence marker, including when the runtime sent no observed value.
  const observed = raw && 'executedModel' in raw ? t3RunObservation({
    executedModel: typeof raw.executedModel === 'string' ? raw.executedModel : undefined,
    executedEffort: typeof raw.effort === 'string' ? raw.effort : undefined,
  }) : t3RunObservation()
  const config = writer.configured && typeof writer.configured === 'object'
    ? writer.configured as { model?: unknown; options?: unknown } : null
  return { configured: config ? { model: config.model, options: config.options } : null, observed }
}
