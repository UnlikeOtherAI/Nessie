import { parseOrganizationId, parseThreadId, parseUserId, type AuthorizedActionContext } from '@nessie/schemas'
import type { RouteDeps } from './types.js'

export const publishBulkRead = async (
  { realtimeHub }: RouteDeps,
  actor: AuthorizedActionContext,
  threadIds: string[],
): Promise<void> => {
  const organizationId = parseOrganizationId(actor.tenant.organizationId)
  const userId = parseUserId(actor.actor.actorId)
  for (let start = 0; start < threadIds.length; start += 16) {
    await Promise.all(threadIds.slice(start, start + 16).map((threadId) => realtimeHub.publishWs([
      { kind: 'organization', organizationId },
      { kind: 'user', organizationId, userId },
    ], {
      data: { threadId: parseThreadId(threadId), refreshReadState: true },
      event: 'thread.read',
    })))
  }
}
