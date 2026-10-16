import type { ScreenBarItem } from '@nessie/screen-bar'
import type { PublishedShellItems } from '../../components/shared/screen-bar-actions'
import { channelDisplayTitle } from '../../lib/channel-display-title'

import type { ShellItemId } from '../../navigation/shell-items'
export { shellItemsForRoot } from '../../navigation/shell-items'

type ShellItemOptions = {
  labels: Record<ShellItemId | 'emptyRecents', string> & {
    directMessageTitle: string
    groupConversationTitle: string
  }
  recents: readonly {
    id: string
    label: string
    type?: 'standard' | 'dm'
    defaultTitleKind?: 'direct_message' | 'group_conversation' | null
  }[]
  unreadCount: number
  focusEnabled: boolean
  focusUpdating: boolean
  onNavigate: (path: string) => void
  onToggleFocus: () => void
  onAccount: () => void
  onTeam: (left?: string) => void
}

export const buildShellItems = (options: ShellItemOptions): PublishedShellItems => {
  const base = (id: ShellItemId) => ({
    id, label: options.labels[id], accessibilityLabel: null, icon: null,
    priority: 0, collapse: 'auto' as const, primary: false, disabled: false, selected: false, tone: null, badge: null,
  })
  const items: ScreenBarItem[] = [
    { ...base('recents'), kind: 'menu', icon: 'history', entries: options.recents.length > 0
      ? options.recents.map((channel) => ({
        kind: 'item' as const, id: channel.id, label: channelDisplayTitle(channel, {
          directMessage: options.labels.directMessageTitle,
          groupConversation: options.labels.groupConversationTitle,
        }), icon: null,
        checked: null, checkbox: false, disabled: false, detail: null,
        href: `/channels/${channel.id}`, external: false,
      }))
      : [{ kind: 'note', id: 'empty', label: options.labels.emptyRecents }] },
    { ...base('alerts'), kind: 'button', submit: false, icon: 'notifications', badge: options.unreadCount },
    { ...base('focus'), kind: 'focus', checked: options.focusEnabled,
      disabled: options.focusUpdating, collapse: 'never', priority: 1 },
    { ...base('account'), kind: 'account', collapse: 'never', priority: 1 },
  ]
  return { items, handlers: {
    recents: (itemId) => {
      const channel = options.recents.find((entry) => entry.id === itemId)
      if (channel) options.onNavigate(`/channels/${channel.id}`)
    },
    alerts: () => options.onNavigate('/alerts'),
    focus: () => { if (!options.focusUpdating) options.onToggleFocus() },
    account: options.onAccount,
    team: options.onTeam,
  } }
}
