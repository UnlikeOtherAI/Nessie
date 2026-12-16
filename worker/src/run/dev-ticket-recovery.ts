import type { TicketHost } from './dev-ticket-host.js'
import { z } from 'zod'
import { AT_REST_SECRET_PURPOSE, decryptWithKeyRing, toEncryptionKeyRing } from '@nessie/runtime'
import type { devT3Connection } from '@nessie/mcp-manage'
import { authorizeDevThread } from './dev-thread-authority.js'
import { launchTicketThread } from './dev-ticket-launch.js'
import { currentWriter, readWriter } from './dev-ticket-writer.js'
import { digest, startArgs, type WorkspaceReader } from './dev-ticket-workspace.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const key = z.object({ taskId: z.string().uuid(), environmentId: z.string().uuid(),
  requestKey: z.string().uuid() }).strict()

export async function recoverTicketThread(ctx: BuiltinToolRuntimeContext, args: unknown,
  connect: typeof devT3Connection,
  readRoutes: WorkspaceReader, host?: TicketHost) {
  const request = key.parse(args)
  const { prisma, executorCommandEncryptionSecret: ring } = ctx
  const auth = await authorizeDevThread(ctx, request.environmentId, request.taskId)
  if (!auth.workId || !ring || !ctx.resolvedBuiltinToolIds?.has('dev_thread_start')) {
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
  if (link.threadId) return { sessionId: link.id, state: link.state, choice: writer.intent.choice }
  if (!writer.intent.sealedStart) throw new Error('No recoverable ticket launch.')
  const input = startArgs.parse(JSON.parse(decryptWithKeyRing(toEncryptionKeyRing(ring),
    AT_REST_SECRET_PURPOSE.executorCommand, writer.intent.sealedStart).plaintext))
  if (input.environmentId !== request.environmentId || input.taskId !== request.taskId
    || input.requestKey !== request.requestKey || digest({ ...input, observedAt: null }) !== link.requestDigest) {
    throw new Error('Ticket launch receipt changed.')
  }
  return launchTicketThread(ctx, input, connect, readRoutes, host)
}
