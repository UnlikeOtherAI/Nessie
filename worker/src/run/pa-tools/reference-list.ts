import { createHash } from 'node:crypto'
import { StoredReferenceListSchema, type StoredReferenceList } from '@nessie/schemas'
import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

const fallback = { documents: 'Document search results', email: 'Email search results', crm: 'CRM records' }

/** The message and its private locators either both commit or neither does. */
export const postReferenceList = async (context: BuiltinToolRuntimeContext, input: StoredReferenceList) => {
  const run = context.runContext
  if (!run) throw new Error('Unable to resolve the current conversation.')
  const sources = StoredReferenceListSchema.parse(input)
  const result = await context.prisma.$transaction(async tx => {
    const clientMessageId = context.toolCallId ? 'reference-list:' + createHash('sha256')
      .update(JSON.stringify([run.run.id, context.toolCallId])).digest('hex') : undefined
    if (clientMessageId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${clientMessageId}, 0))`
      const existing = await tx.message.findUnique({
        where: { threadId_clientMessageId: { threadId: context.run.threadId, clientMessageId } },
        select: { referenceSources: true },
      })
      if (existing?.referenceSources !== null && existing?.referenceSources !== undefined) return null
    }
    const row = await createAgentMessage(tx, run, {
      role: 'assistant', agentId: context.agentId, threadId: context.run.threadId, clientMessageId,
      content: fallback[sources.kind], metadata: { referenceList: { schemaVersion: 1, kind: sources.kind } },
      ...(run.replyRootMessageId ? { rootMessageId: run.replyRootMessageId } : {}),
    })
    await tx.message.update({ where: { id: row.id }, data: { referenceSources: sources } })
    const reply = await applyRunReplyBookkeeping(tx, run, row.createdAt)
    return { row, reply }
  })
  if (result) {
    const { row, reply } = result
    await publishMessageCreated(context.realtimeTransport, run, { content: row.content, messageId: row.id,
      role: 'assistant', ...(row.basis.length ? { restricted: true } : {}), ...(reply ? { reply } : {}) })
  }
  return 'Posted the list in the conversation. Each reader sees the records they can open. Do not repeat the list.'
}
