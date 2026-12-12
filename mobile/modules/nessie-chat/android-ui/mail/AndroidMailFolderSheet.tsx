import { WorkspaceGroup, WorkspaceRow, WorkspaceSheet } from '../WorkspacePrimitives'
import { mailText } from './mailStrings'
import type { ConnectedMailAccountRecord, ConnectedMailFolder, ConnectedMailSource } from './mailTypes'

export function AndroidMailFolderSheet({
  palette, mode, accounts, folders, scope, source, accountId, folder,
  onClose, onSelectAllInboxes, onSelectAccount, onSelectFolder,
}: {
  palette: Record<string, string>
  mode: 'browse' | 'move'
  accounts: readonly ConnectedMailAccountRecord[]
  folders: readonly ConnectedMailFolder[]
  scope: 'all' | 'account'
  source?: ConnectedMailSource
  accountId?: string
  folder: string
  onClose: () => void
  onSelectAllInboxes: () => void
  onSelectAccount: (source: ConnectedMailSource, accountId: string) => void
  onSelectFolder: (folderId: string) => void
}) {
  const t = (key: string) => mailText(palette, key)
  return (
    <WorkspaceSheet palette={palette}
      title={t(mode === 'move' ? 'Move to folder' : 'Folders')}
      onClose={onClose}>
      {mode === 'browse' && accounts.length >= 2 ? (
        <WorkspaceGroup palette={palette}>
          <WorkspaceRow palette={palette} title={t('All Inboxes')} selected={scope === 'all'}
            onPress={onSelectAllInboxes} />
          {accounts.map(acc => (
            <WorkspaceRow key={`${acc.source}:${acc.id}`} palette={palette} title={acc.label}
              preview={acc.address}
              selected={scope === 'account' && source === acc.source && accountId === acc.id}
              onPress={() => onSelectAccount(acc.source, acc.id)} />
          ))}
        </WorkspaceGroup>
      ) : null}
      <WorkspaceGroup palette={palette}>
        {folders.filter(f => f.selectable).map(f => (
          <WorkspaceRow key={f.id} palette={palette} title={f.name}
            selected={mode === 'browse' && scope === 'account' && folder === f.id}
            onPress={() => onSelectFolder(f.id)} />
        ))}
      </WorkspaceGroup>
    </WorkspaceSheet>
  )
}
