import { isDeepStrictEqual } from 'node:util'
import { interruptPausedDevThreads, reserveDevThread, reserveTicketWriter, sameWriterFence,
  ticketWriterFence } from '@nessie/executor-manage'
import { devT3Connection, linkedDevInterrupt, publicThreadUrl, t3State } from '@nessie/mcp-manage'
import { authorizeDevThread } from './dev-thread-authority.js'
import { planTicketLaunch } from './dev-ticket-placement.js'
import { digest, startArgs, ticketWorkspaces, type WorkspaceReader } from './dev-ticket-workspace.js'
import { currentWriter, launchGrant, readWriter, type LaunchIntent } from './dev-ticket-writer.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

export async function launchTicketThread(ctx: BuiltinToolRuntimeContext, args: unknown, connect = devT3Connection,
  readRoutes: WorkspaceReader = ticketWorkspaces) {
  const input = startArgs.parse(args)
  const { prisma, mcpSecrets } = ctx
  const { environmentId, taskId, requestKey } = input
  const auth = await authorizeDevThread(ctx, environmentId, taskId)
  const { organizationId, teamId, projectId, env, workId } = auth
  if (!workId || !mcpSecrets) throw new Error('A live ticket assignment is required.')
  const fence = await ticketWriterFence(prisma, workId)
  if (!fence || fence.agentId !== ctx.agentId || fence.teamId !== teamId || fence.projectId !== projectId
    || fence.taskId !== taskId || fence.organizationId !== organizationId) throw new Error('Ticket authority changed.')
  const request = { environmentId, taskId, requestKey }
  const requestDigest = digest({ ...input, observedAt: null })
  const prior = await prisma.devThreadLink.findUnique({ where: { environmentId_taskId_requestKey: request } })
  if (prior && prior.requestDigest !== requestDigest) throw new Error('Launch key belongs to another request.')
  const original = prior ? await readWriter(prisma, prior.id) : null
  if (prior && (!original || !sameWriterFence(original, fence))) throw new Error('Stale ticket writer.')
  const routes = await readRoutes(fence)
  const matches = routes.filter(r => r.environmentId === environmentId && r.t3ProjectId === input.t3ProjectId
    && r.machineId === env.machineId)
  const route = matches[0]
  if (matches.length !== 1 || !route) throw new Error('Choose one approved, isolated ticket workspace.')
  if (prior && original) {
    await currentWriter(prisma, original, prior, readRoutes)
    if (prior.threadId) {
      if (prior.state === 'failed') throw new Error('The original T3 writer failed. Reconcile that session.')
      return { sessionId: prior.id, state: prior.state, choice: original.intent.choice }
    }
  }
  const grant = await launchGrant(prisma, fence, env.instanceId)
  const plan = await planTicketLaunch(ctx, original ? { ...input, modelSelection: original.intent.choice,
    alternatives: [] } : input, route, routes, connect, !!prior)
  if (prior && prior.credentialDigest !== plan.credentialDigest) throw new Error('The unresolved launch belongs to an earlier sign-in.')
  const intent: LaunchIntent = { grant, policy: digest(route), instanceId: env.instanceId, environmentId,
    t3ProjectId: input.t3ProjectId, repository: route.repository, choice: plan.choice, exhausted: plan.exhausted,
    checkedAt: plan.checked.checkedAt, reason: input.selectionReason, effort: plan.checked.effort,
    provider: plan.checked.modelSelection.instanceId }
  const branch = 'nessie/' + taskId + '/' + workId
  let link = await reserveDevThread(prisma, ctx.executorCommandEncryptionSecret,
    { id: env.id, organizationId, teamId, instanceId: env.instanceId }, auth.ownerUserId,
    { ...request, organizationId, teamId, projectId, runId: ctx.run.id, agentId: ctx.agentId, role: input.role,
      title: input.title, remoteProjectId: input.t3ProjectId, requestDigest, credentialDigest: plan.credentialDigest },
    async (tx, id, machineId) => {
      if (machineId !== route.machineId || !await reserveTicketWriter(tx, { ...fence, id, source: 't3',
        machineId, requestKey, branch, intent })) throw new Error('This ticket already has a writer. Reconcile the original session.')
    })
  const writer = await readWriter(prisma, link.id)
  if (!writer || !sameWriterFence(writer, fence) || !isDeepStrictEqual(writer.intent.choice, plan.choice)
    || writer.intent.provider !== intent.provider || writer.intent.policy !== intent.policy
    || link.credentialDigest !== plan.credentialDigest) throw new Error('Conflicting T3 launch receipt.')
  if (writer.sessionId && !link.threadId) link = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
  await currentWriter(prisma, writer, link, readRoutes)
  if (!link.threadId) {
    await authorizeDevThread(ctx, environmentId, taskId)
    ctx.signal?.throwIfAborted()
    const sent = await plan.client.launch({ clientRequestId: link.id, message: input.message, title: input.title,
      projectId: input.t3ProjectId, runtimeMode: 'approval-required', modelSelection: plan.checked.modelSelection,
      workspaceStrategy: { type: 'worktree', baseRef: 'origin/' + route.repository.base, branch, startFromOrigin: true } })
    const configured = { ...sent.modelSelection, options: sent.modelSelection.options ?? [] }
    const exact = isDeepStrictEqual(configured, plan.checked.modelSelection)
    // Capture identity even when access changed in flight. Only cleanup can use such a receipt.
    await prisma.$transaction(async tx => {
      const changed = await tx.devThreadLink.updateMany({ where: { id: link.id, threadId: null }, data: {
        threadId: sent.threadId, pauseAttemptAt: null, state: exact ? t3State(sent.status ?? 'idle') : 'failed',
        openUrl: publicThreadUrl(sent.link), provider: configured.instanceId, model: configured.model } })
      if (changed.count) await tx.$executeRaw`UPDATE dev_ticket_writers SET session_id = ${sent.threadId},
        last_run_id = ${sent.runId}, configured = ${JSON.stringify(configured)}::jsonb WHERE id = ${link.id}::uuid`
    })
    const saved = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
    if (saved.threadId !== sent.threadId) throw new Error('Conflicting T3 launch receipt.')
    try {
      if (!exact) throw new Error('T3 did not accept the exact model and options.')
      await authorizeDevThread(ctx, environmentId, taskId)
      await currentWriter(prisma, { ...writer, sessionId: sent.threadId, lastRunId: sent.runId }, saved, readRoutes)
    } catch (error) {
      await prisma.$executeRaw`UPDATE dev_ticket_writers SET withdrawn_at = now() WHERE id = ${link.id}::uuid`
      await plan.client.interrupt(sent.threadId, link.id + '/withdrawn').catch(() => undefined)
      throw error
    }
    await interruptPausedDevThreads(prisma, route.machineId, linkedDevInterrupt(prisma, mcpSecrets.resolver, connect),
      ctx.humanAuthorityAdmission)
    return { sessionId: link.id, state: saved.state, choice: plan.choice }
  }
  return { sessionId: link.id, state: link.state, choice: plan.choice }
}
