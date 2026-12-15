import { useCallback, useRef, useState, type DragEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useFileDrop, type FileDrop } from '../../../../hooks/useFileDrop'
import { dragCarriesFiles } from './useFinderDrag'
import type { UploadTarget } from './useUploadQueue'

/**
 * The column's file drop (uploads-and-indexing.md §1).
 *
 * **Where it lands**: the folder row under the pointer if there is one, the
 * column's own folder otherwise — found through `data-finder-folder`, which
 * `FinderRow` already writes, not by learning the row's geometry.
 *
 * **A read-only column** still swallows the event and sets
 * `dropEffect = 'none'`: refusing by doing nothing would let the browser take
 * the drop and navigate away from the app to the dropped file.
 */
const folderRowIdAt = (event: DragEvent<HTMLElement>): string | null => {
  const target = event.target as HTMLElement | null
  const row = target?.closest?.('[data-finder-row][data-finder-folder="true"]')
  return row?.getAttribute('data-finder-row') ?? null
}

export const READ_ONLY_DROP_COPY = "You can't add files here"

export const useColumnFileDrop = ({
  canWrite,
  columnTitle,
  enqueue,
  onRefused,
  target,
  titleOf,
}: {
  canWrite: boolean
  columnTitle: string
  enqueue: ((drop: FileDrop, target: UploadTarget) => void) | undefined
  onRefused?: (message: string) => void
  target: UploadTarget
  titleOf: (pageId: string) => string | undefined
}) => {
  const { t } = useTranslation('knowledgeFinder')
  // The folder row under the pointer, held in a ref as well as state: the
  // entry walk is asynchronous and reads it after the drop handler returned.
  const [hovered, setHovered] = useState<string | null>(null)
  const hoveredRef = useRef<string | null>(null)
  const targetRef = useRef(target)
  targetRef.current = target

  const onDropFiles = useCallback((drop: FileDrop) => {
    const parentPageId = hoveredRef.current ?? targetRef.current.parentPageId
    enqueue?.(drop, { parentPageId, spaceId: targetRef.current.spaceId })
    hoveredRef.current = null
    setHovered(null)
  }, [enqueue])

  const drop = useFileDrop(() => undefined, !canWrite || !enqueue, { onDrop: onDropFiles })

  const track = useCallback((event: DragEvent<HTMLElement>) => {
    if (!dragCarriesFiles(event)) return
    const id = folderRowIdAt(event)
    if (id !== hoveredRef.current) {
      hoveredRef.current = id
      setHovered(id)
    }
  }, [])

  const refuse = useCallback((event: DragEvent<HTMLElement>) => {
    if (!dragCarriesFiles(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'none'
  }, [])

  const columnProps = canWrite && enqueue
    ? {
      dropHandlers: {
        ...drop.dropHandlers,
        onDragLeave: () => {
          drop.dropHandlers.onDragLeave()
          hoveredRef.current = null
          setHovered(null)
        },
        onDragOver: (event: DragEvent<HTMLElement>) => {
          drop.dropHandlers.onDragOver(event)
          track(event)
        },
      },
      fileDropActive: drop.isDragging,
      fileDropCount: drop.draggingCount,
      fileDropDestination: (hovered ? titleOf(hovered) : undefined) ?? columnTitle,
    }
    : {
      dropHandlers: {
        onDragOver: refuse,
        onDrop: (event: DragEvent<HTMLElement>) => {
          if (!dragCarriesFiles(event)) return
          event.preventDefault()
          onRefused?.(t('cannotAddFilesHere'))
        },
      },
      fileDropActive: false,
    }

  return { columnProps }
}
