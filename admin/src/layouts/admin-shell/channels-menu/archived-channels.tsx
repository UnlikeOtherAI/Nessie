import { useTranslation } from 'react-i18next'
import { isProjectOwnedChannelRecord } from '@nessie/schemas'

import {
  sidebarBranch,
  type SidebarBranchAdapter,
  type SidebarMenuGroup,
  type SidebarMenuItem,
} from '../../../components/shared/sidebar-menu'
import { isProtectedRoom } from '../../../components/shared/RoomVisibilityGlyph'
import { Icon } from '../../../components/primitives/icons'
import { useArchivedChannels } from '../../../facades/channels/hooks'
import type { ChannelRecord } from '../../../lib/api-client'
import type { ChannelsMenuInput } from './input'

/** What the menu's open state is remembered under. */
export const ARCHIVED_CHANNELS_ROW_ID = 'archived-channels'

type ArchivedChannelsParams = {
  currentChannelId?: string
  onNavigateChannel: (channelId: string) => void
}

/** The archived rooms the server lists for this person, by name. */
export const archivedChannelRows = (
  channels: readonly ChannelRecord[],
  { currentChannelId, onNavigateChannel, protectedLabel }: ArchivedChannelsParams & { protectedLabel: string },
): SidebarMenuItem[] => channels
  .filter((channel) => Boolean(channel.archivedAt) && channel.type !== 'dm' && !channel.dashboardId
    && isProjectOwnedChannelRecord(channel))
  .sort((left, right) => left.label.localeCompare(right.label))
  .map((channel) => ({
    hint: channel.scope === 'standalone' ? undefined : channel.projectName ?? undefined,
    id: `archived-channel:${channel.id}`,
    kind: 'row',
    label: channel.label,
    leading: isProtectedRoom(channel.visibility)
      ? <Icon name="lock" title={protectedLabel} />
      : { icon: 'channel' },
    onSelect: () => onNavigateChannel(channel.id),
    prewarm: `/channels/${channel.id}`,
    selection: channel.id === currentChannelId ? 'current' : undefined,
  }))

/** Mounted while the row is open, so the archived rooms are asked for only then. */
export const ArchivedChannelsBranch: SidebarBranchAdapter<ArchivedChannelsParams> = ({ children, params }) => {
  const { t } = useTranslation('shell')
  const { t: common } = useTranslation('common')
  const query = useArchivedChannels()

  if (query.isPending) return children({ label: common('loading'), status: 'loading' })
  if (query.isLoadingError) {
    return children({
      message: t('sidebar.archivedChannelsLoadFailed'),
      onRetry: () => void query.refetch(),
      retryLabel: common('retry'),
      status: 'error',
    })
  }
  const rows = archivedChannelRows(query.data ?? [], {
    ...params,
    protectedLabel: common('visibility.protectedChannel'),
  })
  return children({
    items: rows.length > 0
      ? rows
      : [{ id: 'archived-channels-empty', kind: 'note', text: t('sidebar.noArchivedChannels'), tone: 'quiet' }],
    status: 'ready',
  })
}

/**
 * The way back to an archived channel: one folded row under the sections.
 * Opening a room from it shows Unarchive in the room's details to whoever
 * may use it.
 */
export const archivedChannelsGroup = (input: ChannelsMenuInput): SidebarMenuGroup => ({
  domId: 'sidebar-nav-archived',
  id: 'archived',
  items: {
    items: [{
      children: sidebarBranch(ArchivedChannelsBranch, {
        currentChannelId: input.currentChannelId,
        onNavigateChannel: input.onNavigateChannel,
      }),
      childrenDomId: 'sidebar-archived-channels',
      expansion: {
        id: ARCHIVED_CHANNELS_ROW_ID,
        labels: {
          collapse: input.t.shell('sidebar.hideArchivedChannels'),
          expand: input.t.shell('sidebar.showArchivedChannels'),
        },
        mode: 'toggle',
        startsExpanded: false,
      },
      id: ARCHIVED_CHANNELS_ROW_ID,
      kind: 'row',
      label: input.t.shell('sidebar.archivedChannels'),
      leading: { icon: 'archive' },
      onSelect: () => input.onToggleArchivedChannels(),
      tone: 'quiet',
    }],
    status: 'ready',
  },
  separated: true,
})
