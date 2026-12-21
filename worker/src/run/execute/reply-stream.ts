import { parseRunId } from '@nessie/schemas'
import type { ExecutionDependencies, RunContext } from './types.js'

/** A reply occupies one place from its first visible text through publication.
 * Keep the actual send time intact for read cursors and history pagination. */
export const publishReplyDelta = async (
  deps: Pick<ExecutionDependencies, 'realtimeTransport'>, context: RunContext, content: string,
): Promise<void> => {
  if (!content) return
  context.replyStartedAt ??= new Date().toISOString()
  await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.delta', {
    content, runId: parseRunId(context.run.id), replyStartedAt: context.replyStartedAt,
  })
}
