import { ChannelFileRecordSchema, MAX_PAGE_LIMIT, type ChannelFileRecord } from '@nessie/schemas'
import { usePagedList } from '../pagination/usePagedList'
import { channelKeys } from './keys'

export type { ChannelFileRecord }

/**
 * A conversation's files, newest first, a page at a time
 * (`GET /api/v1/messaging/channels/:channelId/files`).
 *
 * A page is the server's largest, so the first one fills a large desktop
 * window with tiles. The server judges every file for this reader and can only
 * walk forwards, so Previous retraces the cursors kept in the address under
 * `files-` (`backward: 'trail'`). A file sent while the tab is open arrives
 * with the next read; there is no live lane.
 */
export const useChannelFiles = (channelId: string | undefined) =>
  usePagedList<ChannelFileRecord>({
    backward: 'trail',
    enabled: Boolean(channelId),
    limit: MAX_PAGE_LIMIT,
    maxPageSize: MAX_PAGE_LIMIT,
    paramPrefix: 'files-',
    path: `/api/v1/messaging/channels/${channelId}/files`,
    preferenceKey: 'conversation-files',
    queryKey: channelKeys.files(channelId),
    schema: ChannelFileRecordSchema.array(),
    scope: channelId,
  })
