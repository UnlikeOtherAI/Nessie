import { useTranslation } from 'react-i18next'
import type { ConnectedMailAccountRecord, ConnectedMailFolder, ConnectedMailSource } from '@nessie/schemas'
import type { IconName } from '../../../components/primitives/icons'
import type {
  SidebarBranchAdapter,
  SidebarMenuItem,
  SidebarMenuRow,
} from '../../../components/shared/sidebar-menu'
import { mailPath, useConnectedMailFolders } from '../../../facades/mail/hooks'

export type SidebarMailFoldersParams = {
  account: ConnectedMailAccountRecord
  activeAccountId?: string
  activeFolder?: string
  activeSource?: ConnectedMailSource
  onCompose: (account: ConnectedMailAccountRecord) => void
  onOpenPath: (path: string) => void
  onReconnect: (account: ConnectedMailAccountRecord) => void
}

const folderIcon = (role: ConnectedMailFolder['role']): IconName => {
  switch (role) {
    case 'inbox':
      return 'inbox'
    case 'flagged':
      return 'star'
    case 'drafts':
      return 'fileText'
    case 'sent':
      return 'arrowRight'
    case 'archive':
      return 'archive'
    case 'trash':
      return 'trash'
    case 'junk':
      return 'circleAlert'
    case 'custom':
    default:
      return 'folder'
  }
}

export const SidebarMailFoldersBranch: SidebarBranchAdapter<SidebarMailFoldersParams> = ({
  children,
  params: {
    account,
    activeAccountId,
    activeFolder,
    activeSource,
    onCompose,
    onOpenPath,
    onReconnect,
  },
}) => {
  const { t } = useTranslation('mailConnections')
  const foldersQuery = useConnectedMailFolders({
    accountId: account.id,
    source: account.source,
  })

  if (account.status === 'needs_reauthorization') {
    return children({
      items: [
        {
          action: {
            label: t('mail.reconnect'),
            onPress: () => onReconnect(account),
          },
          id: `mail:${account.id}:reauth`,
          kind: 'note',
          text: t('inbox.accountNeedsReauth'),
          tone: 'error',
        },
      ],
      status: 'ready',
    })
  }

  if (foldersQuery.isPending) {
    return children({
      items: [],
      label: t('mail.loadingMail'),
      status: 'loading',
    })
  }

  if (foldersQuery.isError) {
    return children({
      items: [],
      message: t('inbox.foldersLoadFailed'),
      onRetry: () => void foldersQuery.refetch(),
      retryLabel: t('mail.tryAgain'),
      status: 'error',
    })
  }

  const basePath = mailPath({ accountId: account.id, source: account.source })
  const isCurrentAccount = activeSource === account.source && activeAccountId === account.id

  const folderLabel = (folder: ConnectedMailFolder): string =>
    folder.role === 'custom'
      ? folder.name
      : t(`inbox.folders.${folder.role}`, { defaultValue: folder.name })

  const items: SidebarMenuItem[] = [
    {
      id: `mail:${account.id}:compose`,
      kind: 'row',
      label: t('mail.newEmail'),
      leading: { icon: 'pencilLine' },
      onSelect: () => onCompose(account),
      tone: 'quiet',
    },
    ...(foldersQuery.data ?? [])
      .filter((folder) => folder.selectable !== false)
      .map((folder): SidebarMenuRow => {
      const target =
        folder.role === 'inbox' && folder.id.toUpperCase() === 'INBOX'
          ? basePath
          : `${basePath}?folder=${encodeURIComponent(folder.id)}`
      const isSelected = Boolean(
        isCurrentAccount
        && (activeFolder
          ? activeFolder === folder.id
          : folder.role === 'inbox'),
      )
      return {
        id: `mail:${account.id}:folder:${folder.id}`,
        kind: 'row',
        label: folderLabel(folder),
        leading: { icon: folderIcon(folder.role) },
        onSelect: () => onOpenPath(target),
        prewarm: basePath,
        selection: isSelected ? 'current' : undefined,
        unread: folder.unreadCount > 0 ? folder.unreadCount : undefined,
      }
    }),
  ]

  return children({
    items,
    status: 'ready',
  })
}
