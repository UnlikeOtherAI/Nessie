import { followThreadConfig } from './dev-ticket-config.js'
import { followHandedOffSession } from './dev-ticket-handoff.js'
import { followSession } from './dev-ticket-follow.js'
import { z } from 'zod'
import { AT_REST_SECRET_PURPOSE, decryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import type { devT3Connection } from '@nessie/mcp-manage'
import { authorizeDevThread, hasDevTicketLaunchTool } from './dev-thread-authority.js'
import { launchEvidence, launchTicketThread } from './dev-ticket-launch.js'
import { currentWriter, readWriter } from './dev-ticket-writer.js'
import { digest, startArgs, type WorkspaceReader } from './dev-ticket-workspace.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const key = z.object({ taskId: z.string().uuid(), environmentId: z.string().uuid(),
  requestKey: z.string().uuid(), refresh: z.boolean().optional() }).strict()

export async function recoverTicketThread(ctx: BuiltinToolRuntimeContext, args: unknown,
  connect: typeof devT3Connection,
  readRoutes: WorkspaceReader) {
  const { refresh, ...request } = key.parse(args)
  const { prisma, executorCommandEncryptionSecret: ring } = ctx
  const auth = await authorizeDevThread(ctx, request.environmentId, request.taskId)
  if (!auth.workId || !ring || !hasDevTicketLaunchTool(ctx.resolvedBuiltinToolIds)) {
    throw new Error('Ticket launch authority is required for recovery.')
  }
  let link = await prisma.devThreadLink.findUnique({ where: { environmentId_taskId_requestKey: request } })
  if (!link) {
    const moved = await prisma.devTicketWriter.findFirst({ where: {
      taskId: request.taskId, requestKey: request.requestKey, organizationId: auth.organizationId,
      teamId: auth.teamId, workId: auth.workId, agentId: ctx.agentId, projectId: auth.projectId,
      intent: { path: ['originalEnvironmentId'], equals: request.environmentId },
    }, select: { id: true } })
    if (moved) link = await prisma.devThreadLink.findUnique({ where: { id: moved.id } })
  }
  const writer = link && await readWriter(prisma, link.id)
  if (!link || !writer || writer.workId !== auth.workId || writer.agentId !== ctx.agentId
    || writer.requestKey !== request.requestKey || writer.teamId !== auth.teamId
    || writer.projectId !== auth.projectId) {
    throw new Error('No matching ticket launch.')
  }
  const currentAuth = await authorizeDevThread(ctx, link.environmentId, link.taskId)
  const route = await currentWriter(prisma, writer, link, readRoutes)
  if (writer.pendingTurn && link.threadId) return { sessionId: link.id, pendingSend: true,
    notice: 'T3 has not confirmed the last send. If moved, read imports:true on the original to check for a '
      + 'settled destination and merge. Otherwise reconcile only the identical message and request key. '
      + 'If either is missing, escalate once. Do not send new instructions or replace the writer.' }
  if (refresh && link.threadId && auth.triggerId && ctx.mcpSecrets) {
    const resolver = ctx.mcpSecrets.resolver
    const { client, credentialDigest } = await connect(prisma, resolver, auth.organizationId,
      currentAuth.env.instanceId, auth.triggerId)
    if (credentialDigest !== link.credentialDigest) throw new Error('The T3 sign-in changed.')
    const page = await client.read(link.threadId, { limit: 1 }, 50)
    if (page.thread.movedTo || page.thread.archived) {
      const moved = await followHandedOffSession({ db: prisma, writer, link, route, readRoutes, resolver, connect,
        destination: page.thread.movedTo, encryption: ring, triggerId: auth.triggerId,
        ownerUserId: currentAuth.ownerUserId })
      if (!moved) throw new Error('Could not verify the destination Computer. Inspect dev_thread_read with imports:true. Do not start another writer.')
      return { sessionId: link.id, environmentId: moved.env.id, state: moved.link.state, moved: true,
        choice: moved.writer.intent.choice, ...launchEvidence(moved.writer) }
    }
    const current = await followSession(prisma, client, writer, link, page)
    const synced = await followThreadConfig(prisma, current, link, route, page, ring)
    await currentWriter(prisma, synced.writer, synced.link, readRoutes)
    return { sessionId: link.id, environmentId: link.environmentId, state: link.state,
      choice: synced.writer.intent.choice, ...launchEvidence(synced.writer) }
  }
  if (link.threadId) return { sessionId: link.id, state: link.state, choice: writer.intent.choice,
    ...launchEvidence(writer) }
  if (!writer.intent.sealedStart) throw new Error('No recoverable ticket launch.')
  const input = startArgs.parse(JSON.parse(decryptWithKeyRing(toEncryptionKeyRing(ring),
    AT_REST_SECRET_PURPOSE.executorCommand, writer.intent.sealedStart).plaintext))
  if (input.environmentId !== request.environmentId || input.taskId !== request.taskId
    || input.requestKey !== request.requestKey || digest({ ...input, observedAt: null }) !== link.requestDigest) {
    throw new Error('Ticket launch receipt changed.')
  }
  return launchTicketThread(ctx, input, connect, readRoutes)
}
