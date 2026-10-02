import { useEffect } from 'react'
import { parseChannelId, parseThreadId } from '@nessie/schemas'
import type { Location } from 'react-router-dom'
import type { ChannelRecord } from '../../../../lib/api-client'
import { reportPushSurface } from '../../../../lib/push-surface'

type Args = {
  activeChannel: ChannelRecord | null
  activeThreadId: string | null | undefined
  location: Location
  openRootMessageId: string | null
  visibleActiveTab: string
}

export const useReportChannelPushSurface = ({
  activeChannel,
  activeThreadId,
  location,
  openRootMessageId,
  visibleActiveTab,
}: Args): void => {
  // The record and the location object are re-created whenever the channel list
  // refetches, which every incoming message triggers. Depending on them would
  // report "left" and then "back" on each reply, and a push checked in that
  // gap would ring a person who never looked away. Only what identifies the
  // conversation may restart this report.
  const activeChannelId = activeChannel?.id
  const { pathname, search } = location
  useEffect(() => {
    const route = { pathname, search }
    if (visibleActiveTab !== 'messages' || !activeChannelId || !activeThreadId) {
      reportPushSurface(null, route)
      return undefined
    }
    reportPushSurface({
      channelId: parseChannelId(activeChannelId),
      kind: 'channel',
      rootMessageId: openRootMessageId,
      threadId: parseThreadId(activeThreadId),
    }, route)
    return () => reportPushSurface(null, route)
  }, [activeChannelId, activeThreadId, openRootMessageId, pathname, search, visibleActiveTab])
}
