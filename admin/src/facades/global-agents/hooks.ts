import type { ChannelRecord, GlobalAgentHomeResponse } from '../../lib/api-client'
import { upsertChannel } from '../channels/channel-cache'
import { channelKeys } from '../channels/keys'
import { useApiMutation } from '../shared/api-hooks'

export const AGENT_DESIGNER_SLUG = 'agent-designer'
export const DASHBOARD_DESIGNER_SLUG = 'dashboard-designer'

export const useOpenGlobalAgentHome = (board?: { projectId: string; boardId: string }) =>
  useApiMutation<GlobalAgentHomeResponse, string>({
    invalidate: [channelKeys.all],
    mutationFn: (apiClient, slug) =>
      apiClient.post<GlobalAgentHomeResponse>(
        board
          ? `/api/v1/messaging/projects/${board.projectId}/boards/${board.boardId}/project-manager`
          : `/api/v1/messaging/global-agents/${slug}/home`,
      ),
    onSuccess: (response, _slug, { queryClient }) => {
      queryClient.setQueryData<ChannelRecord[] | undefined>(
        channelKeys.all,
        (current) => upsertChannel(current, response.channel),
      )
    },
  })
