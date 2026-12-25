import { FinderFolderWelcome, type FinderFolderWelcomeProps } from './FinderFolderWelcome'
import { useColumnFileDrop } from './useColumnFileDrop'
import type { FinderUploads } from './UploadQueue'
import type { UploadTarget } from './useUploadQueue'
import { FinderScopeReadState } from './FinderScopeReadState'

export const FinderFolderLanding = ({
  onCreateWebsite, onCreateWireframe, pendingQuery,
  canWrite, empty, folderName, target, uploads, onCreateFolder, onCreateDocument, onCreateSpreadsheet,
}: {
  canWrite: boolean
  empty: boolean
  folderName: string
  target: UploadTarget
  uploads: FinderUploads
  pendingQuery?: { isLoading: boolean; isError: boolean; refetch: () => unknown }
} & Pick<FinderFolderWelcomeProps, 'onCreateFolder' | 'onCreateDocument' | 'onCreateSpreadsheet' | 'onCreateWebsite' | 'onCreateWireframe'>) => {
  const { columnProps } = useColumnFileDrop({
    canWrite, columnTitle: folderName, enqueue: uploads.queue.enqueue,
    onRefused: uploads.notice, target, titleOf: () => undefined,
  })
  if (pendingQuery) return <FinderScopeReadState query={pendingQuery} />
  return (
    <div className="relative flex h-full min-h-0 items-start overflow-y-auto" {...columnProps.dropHandlers}
      data-testid="finder-folder-landing">
      <FinderFolderWelcome dropActive={columnProps.fileDropActive} dropCount={columnProps.fileDropCount}
        empty={empty} folderName={folderName}
        onCreateWebsite={onCreateWebsite} onCreateWireframe={onCreateWireframe}
        onCreateFolder={onCreateFolder} onCreateDocument={onCreateDocument} onCreateSpreadsheet={onCreateSpreadsheet}
        onUpload={canWrite ? () => uploads.openPicker(target) : undefined} />
    </div>
  )
}
