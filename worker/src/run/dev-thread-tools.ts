import { liveDevThreadStates, devThreadAdmission, interruptPausedDevThreads,
  reserveDevThread } from '@nessie/executor-manage'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { devT3Connection, linkedDevInterrupt, linkedThreadLog, publicThreadUrl, t3State } from '@nessie/mcp-manage'
import type { BuiltinToolRuntimeContext } from './tool-types.js'
import { authorizeDevThread } from './dev-thread-authority.js'

const id = z.string().uuid()
const message = z.string().min(1).max(20_000)
const startArgs = z.object({ taskId: id, environmentId: id, t3ProjectId: z.string().min(1).max(200), requestKey: id,
  role: z.enum(['implementer', 'reviewer', 'helper']), title: z.string().min(1).max(300), message,
    parentId: id.optional() }).strict()
const linkArgs = z.object({ sessionId: id }).strict()

const requestScope = (auth: Awaited<ReturnType<typeof authorizeDevThread>>) => ({
  id: auth.env.id, teamId: auth.teamId, organizationId: auth.organizationId, instanceId: auth.env.instanceId,
})

export async function runDevThread(name: string, args: unknown, ctx: BuiltinToolRuntimeContext,
  connect = devT3Connection) {
  const { prisma, mcpSecrets } = ctx
  if (!mcpSecrets) throw new Error('T3 Code connections are unavailable.')
  if (name === 'dev_thread_start') {
    const input = startArgs.parse(args)
    const auth = await authorizeDevThread(ctx, input.environmentId, input.taskId)
    const remote = await connect(prisma, mcpSecrets.resolver, auth.organizationId, auth.env.instanceId, auth.triggerId)
    if (input.parentId && !await prisma.devThreadLink.count({ where: { id: input.parentId, taskId: input.taskId,
      environmentId: input.environmentId, threadId: { not: null } } })) throw new Error('Parent session not found.')
    const requestDigest = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    const request = { environmentId: auth.env.id, taskId: input.taskId, requestKey: input.requestKey }
    const link = await reserveDevThread(prisma, ctx.executorCommandEncryptionSecret, requestScope(auth),
      auth.ownerUserId, { ...request, organizationId: auth.organizationId, teamId: auth.teamId,
        runId: ctx.run.id, projectId: auth.projectId, remoteProjectId: input.t3ProjectId, agentId: ctx.agentId,
        role: input.role, parentId: input.parentId, title: input.title, requestDigest,
        credentialDigest: remote.credentialDigest })
    if (link.threadId) return { sessionId: link.id, state: link.state }
    if (link.credentialDigest !== remote.credentialDigest) throw new Error('The unresolved launch belongs to an earlier sign-in.')
    const sent = await remote.client.launch({ clientRequestId: link.id, message: input.message, title: input.title,
      projectId: input.t3ProjectId })
    const state = t3State(sent.status ?? 'idle')
    await prisma.devThreadLink.updateMany({ where: { id: link.id, threadId: null }, data: { threadId: sent.threadId,
      pauseAttemptAt: null, state, openUrl: publicThreadUrl(sent.link),
      provider: sent.modelSelection.instanceId.slice(0, 60),
      model: sent.modelSelection.model.slice(0, 120) } })
    const saved = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
    if (saved.threadId !== sent.threadId) throw new Error('Conflicting T3 launch receipt.')
    if (auth.env.machineId) await interruptPausedDevThreads(prisma, auth.env.machineId,
      linkedDevInterrupt(prisma, mcpSecrets.resolver, connect), ctx.humanAuthorityAdmission)
    return { sessionId: link.id, state: saved.state }
  }
  const { sessionId } = linkArgs.strip().parse(args)
  const link = await prisma.devThreadLink.findFirst({ where: { id: sessionId,
    organizationId: ctx.actorContext.tenant.organizationId } })
  if (!link?.threadId) throw new Error('No access to this ticket thread.')
  const auth = await authorizeDevThread(ctx, link.environmentId, link.taskId)
  const { client } = await connect(prisma, mcpSecrets.resolver, auth.organizationId, auth.env.instanceId,
    auth.triggerId)
  switch (name) {
    case 'dev_thread_read': {
      const page = linkArgs.extend({ limit: z.number().int().min(1).max(100).default(50), before: z.string().optional(),
        after: z.string().optional() }).parse(args)
      return linkedThreadLog(prisma, client, link, page, null)
    }
    case 'dev_thread_wait': {
      const input = linkArgs.extend({ timeoutMs: z.number().int().min(1).max(30_000).default(10_000) }).parse(args)
      return client.wait(link.threadId, input.timeoutMs)
    }
    case 'dev_thread_send': {
      const input = linkArgs.extend({ message, requestKey: id }).parse(args)
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM dev_environments WHERE id = ${auth.env.id}::uuid FOR UPDATE`
        const env = await tx.devEnvironment.findFirstOrThrow({ where: requestScope(auth) })
        const row = await tx.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
        const active = liveDevThreadStates.some(state => state === row.state)
        const reason = await devThreadAdmission(tx, ctx.executorCommandEncryptionSecret, env, link.taskId,
          auth.ownerUserId, { id: link.id, active })
        if (reason) throw new Error(reason)
        if (!active) await tx.devThreadLink.update({ where: { id: row.id }, data: { state: 'starting' } })
      })
      const sent = await client.send(link.threadId, input.message, link.id + '/' + input.requestKey)
      await prisma.devThreadLink.update({ where: { id: link.id }, data: { state: t3State(sent.status),
        turnKey: input.requestKey, pauseAttemptAt: null, pauseDeliveredAt: null } })
      if (auth.env.machineId) await interruptPausedDevThreads(prisma, auth.env.machineId,
        linkedDevInterrupt(prisma, mcpSecrets.resolver, connect), ctx.humanAuthorityAdmission)
      return sent
    }
    case 'dev_thread_interrupt': {
      const input = linkArgs.extend({ requestKey: id }).parse(args)
      return client.interrupt(link.threadId, link.id + '/' + input.requestKey)
    }
    default: throw new Error('Unknown Dev tool.')
  }
}
