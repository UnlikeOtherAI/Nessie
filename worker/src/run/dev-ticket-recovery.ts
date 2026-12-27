import { followTicketHandoff } from './dev-ticket-handoff.js'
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
  const link = await prisma.devThreadLink.findUnique({ where: { environmentId_taskId_requestKey: request } })
  const writer = link && await readWriter(prisma, link.id)
  if (!link || !writer || writer.workId !== auth.workId || writer.agentId !== ctx.agentId
    || writer.requestKey !== request.requestKey || writer.teamId !== auth.teamId
    || writer.projectId !== auth.projectId) {
    throw new Error('No matching ticket launch.')
  }
  await currentWriter(prisma, writer, link, readRoutes)
  if (refresh && link.threadId && auth.triggerId && ctx.mcpSecrets) {
    const resolver = ctx.mcpSecrets.resolver
    const { client, credentialDigest } = await connect(prisma, resolver, auth.organizationId, auth.env.instanceId, auth.triggerId)
    if (credentialDigest !== link.credentialDigest) throw new Error('The T3 sign-in changed.')
    const page = await client.read(link.threadId, { limit: 1 }, 50)
    if (page.thread.movedTo) return followTicketHandoff(prisma, writer, link, page.thread, auth.triggerId,
      resolver, connect, readRoutes, ring)
    const current = await followSession(prisma, client, writer, link, page)
    await currentWriter(prisma, current, link, readRoutes)
    return { sessionId: link.id, state: link.state, choice: writer.intent.choice, ...launchEvidence(current),
      currentModel: page.thread.model }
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
