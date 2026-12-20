import type { ChannelRecord } from '../../../../lib/api-client'

/**
 * A bare `/channels` selects the first channel in the list. While the list is
 * loading, failed, or empty there is nothing to select, and the workspace must
 * show the list's own state instead of the room chrome (header, tabs, the
 * "send the first message" prompt) for a channel that does not exist.
 * Structural facts only: the route, the scope and the resolved channel.
 */
export const hasNoRoomToShow = (input: {
  activeChannel: ChannelRecord | null | undefined
  channelId: string | undefined
  hasScope: boolean
  isComposeRoute: boolean
}): boolean => !input.hasScope && !input.channelId && !input.activeChannel && !input.isComposeRoute
