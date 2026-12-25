import { useEffect } from 'react'
import { useLocation } from 'react-router-dom'
import { parseChannelId, parseThreadId } from '@nessie/schemas'
import { reportPushSurface } from '../../../../lib/push-surface'

/**
 * With its chat put away, the designer's answer shows under the design. Whoever
 * watches the design has it in view, so it does not also ring as a new message.
 */
export const useReportDesignChat = (
  conversation: { channelId: string; threadId: string } | undefined, watched: boolean,
): void => {
  const { pathname, search } = useLocation()
  const channelId = watched ? conversation?.channelId : undefined
  const threadId = watched ? conversation?.threadId : undefined
  useEffect(() => {
    if (!channelId || !threadId) return undefined
    const route = { pathname, search }
    reportPushSurface({
      channelId: parseChannelId(channelId), kind: 'channel', rootMessageId: null, threadId: parseThreadId(threadId),
    }, route)
    return () => reportPushSurface(null, route)
  }, [channelId, pathname, search, threadId])
}
