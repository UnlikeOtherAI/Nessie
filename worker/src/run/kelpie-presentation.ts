import { setTimeout } from 'node:timers/promises'
import { createKelpiePresentation, readKelpiePresentation } from '@nessie/runtime/kelpie'
import { WsScopeSchema, type KelpieOwner } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

/** Presentation is an explicit, bounded tool action on the sending document. */
export const presentKelpieOnSendingDevice = async (context: BuiltinToolRuntimeContext, owner: KelpieOwner,
  requesterUserId: string, teamId: string) => {
  if (!context.toolCallId) throw new Error('Browser needs a durable tool invocation.')
  const { scope, request } = await createKelpiePresentation(context.prisma, { owner, requesterUserId, teamId,
    organizationId: context.channel.organizationId, threadId: context.run.threadId,
    messageId: context.run.messageId, runId: context.run.id, toolCallId: context.toolCallId })
  const audience = WsScopeSchema.parse({ kind: 'user', userId: requesterUserId,
    organizationId: scope.organizationId, teamId })
  let nextPublish = 0
  while (Date.now() < Date.parse(request.expiresAt)) {
    context.signal?.throwIfAborted()
    const row = await readKelpiePresentation(context.prisma, scope, request.id)
    if (!row || row.status === 'failed') throw new Error('Browser could not open and connect on the sending device.')
    if (row.status === 'ready' && row.device_id) return { deviceId: row.device_id, status: 'ready' as const }
    if (Date.now() >= nextPublish) {
      await context.realtimeTransport.publishWs([audience], { event: 'kelpie.presentation',
        data: { clientId: scope.clientId, threadId: scope.threadId } })
      nextPublish = Date.now() + 2_000
    }
    await setTimeout(500, undefined, { signal: context.signal })
  }
  throw new Error('Browser did not connect on the sending device in time. Return to the conversation and try again.')
}
