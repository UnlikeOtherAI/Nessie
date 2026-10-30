import { DropZoneOverlay } from '../../../shared/DropZoneOverlay'
import { FinderFolderWelcome } from './FinderFolderWelcome'
import { useColumnFileDrop } from './useColumnFileDrop'
import type { FinderUploads } from './UploadQueue'
import type { UploadTarget } from './useUploadQueue'

export const FinderFolderLanding = ({ canWrite, folderName, target, uploads }: {
  canWrite: boolean
  folderName: string
  target: UploadTarget
  uploads: FinderUploads
}) => {
  const { columnProps } = useColumnFileDrop({
    canWrite, columnTitle: folderName, enqueue: uploads.queue.enqueue,
    onRefused: uploads.notice, target, titleOf: () => undefined,
  })
  return (
    <div className="relative flex h-full min-h-0 items-center overflow-y-auto" {...columnProps.dropHandlers}
      data-testid="finder-folder-landing">
      <DropZoneOverlay active={columnProps.fileDropActive} count={columnProps.fileDropCount} destination={folderName} />
      <FinderFolderWelcome folderName={folderName}
        onUpload={canWrite ? () => uploads.openPicker(target) : undefined} />
    </div>
  )
}
