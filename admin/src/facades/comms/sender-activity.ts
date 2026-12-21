import { COMMS_SENDER_ACTIVITY_BATCH_SIZE } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { assertCurrentTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { withQueryParams } from '../../lib/url'
import type { ThreadMessagePage } from '../threads/queries'

type ActivityResponse = { pages: { threadId: string; page: ThreadMessagePage }[] }
type Pending = {
  ids: Set<string>
  result: Promise<Map<string, ThreadMessagePage>>
}

/** Join observers that mount or refresh together. Each still owns its ordinary
 * thread query, older cursors, live updates and retries. The reader captures
 * one sender and one team generation, and retains no settled responses.
 */
export const createSenderActivityReader = (
  api: Pick<ApiClient, 'get'>, team: TeamContentContext, anchorId: string, identityId: string, endpointId?: string,
) => {
  let pending: Pending | undefined
  const read = async (ids: Set<string>) => {
    // The reader refreshes sibling histories together in one turn.
    await Promise.resolve()
    if (pending?.ids === ids) pending = undefined
    assertCurrentTeamContent(team)
    const { pages } = await api.get<ActivityResponse>(
      withQueryParams(`/api/v1/comms/conversations/${encodeURIComponent(anchorId)}/sender/activity`, {
        endpointId, identityId, threadIds: [...ids].join(','),
      }),
    )
    assertCurrentTeamContent(team)
    return new Map(pages.map(({ threadId, page }) => [threadId, page]))
  }
  return async (threadId: string): Promise<ThreadMessagePage> => {
    if (!pending || pending.ids.size === COMMS_SENDER_ACTIVITY_BATCH_SIZE) {
      const ids = new Set<string>()
      pending = { ids, result: read(ids) }
    }
    pending.ids.add(threadId)
    const page = (await pending.result).get(threadId)
    if (!page) throw new Error('Sender activity is unavailable')
    return page
  }
}
