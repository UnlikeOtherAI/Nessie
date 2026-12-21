import { createHash } from 'node:crypto'
import { setTimeout } from 'node:timers/promises'
import { createKelpiePresentation, readKelpiePresentation } from '@nessie/runtime/kelpie'
import { WsScopeSchema, type KelpieOwner } from '@nessie/schemas'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

// Provider references are opaque text. Reserve a real ToolCall before presentation
// and give a replay of this invocation the same row and the original deadline.
export const presentationRecordId = (runId: string, providerId: string): string => {
  const hex = createHash('sha256').update(JSON.stringify(['kelpie_browsers', runId, providerId])).digest('hex')
  return [hex.slice(0, 8), hex.slice(8, 12), '5' + hex.slice(13, 16), 'a' + hex.slice(17, 20), hex.slice(20, 32)].join('-')
}

/** Presentation is an explicit, bounded tool action on the sending document. */
export const presentKelpieOnSendingDevice = async (context: BuiltinToolRuntimeContext, owner: KelpieOwner,
  requesterUserId: string, teamId: string, reserved: (id: string) => void) => {
  if (!context.toolCallId) throw new Error('Browser needs a durable tool invocation.')
  const toolCallId = presentationRecordId(context.run.id, context.toolCallId)
  await context.prisma.toolCall.upsert({ where: { id: toolCallId }, update: {},
    create: { id: toolCallId, runId: context.run.id, agentId: context.agentId, toolName: 'kelpie_browsers',
      startedAt: new Date(), inputSummary: JSON.stringify({ action: 'open' }) }, select: { id: true } })
  reserved(toolCallId)
  const { scope, request } = await createKelpiePresentation(context.prisma, { owner, requesterUserId, teamId,
    organizationId: context.channel.organizationId, threadId: context.run.threadId,
    messageId: context.run.messageId, runId: context.run.id, toolCallId })
  const audience = WsScopeSchema.parse({ kind: 'user', userId: requesterUserId,
    organizationId: scope.organizationId, teamId })
  let nextPublish = 0
  while (Date.now() < Date.parse(request.expiresAt)) {
    context.signal?.throwIfAborted()
    const row = await readKelpiePresentation(context.prisma, scope, request.id)
    if (!row || row.status === 'failed') throw new Error('The sending app could not connect. Retry action=open without a deviceId to use the next available browser.')
    if (row.status === 'ready' && row.device_id) return { deviceId: row.device_id, status: 'ready' as const }
    if (Date.now() >= nextPublish) {
      await context.realtimeTransport.publishWs([audience], { event: 'kelpie.presentation',
        data: { clientId: scope.clientId, threadId: scope.threadId } })
      nextPublish = Date.now() + 2_000
    }
    await setTimeout(500, undefined, { signal: context.signal })
  }
  throw new Error('The sending app timed out before any page action. Retry action=open without a deviceId to check other browsers.')
}
