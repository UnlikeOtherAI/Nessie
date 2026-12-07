import { Suspense, useEffect } from 'react'

import type { BoardRecord } from '../../facades/boards/hooks'
import { lazyDoorway, preloadWhenIdle } from '../../hooks/lazy-doorway'
import { readNativeShellInfo } from '../../lib/native-shell'
import { NativePhoneChat } from './NativePhoneChat'

// The dialog Settings › Boards opens too. Its code stays out of the first
// download (docs/standards/admin/first-load.md) and is mounted only while open.
const BoardCreateDialog = lazyDoorway(() =>
  import('../../components/features/projects/kanban/BoardCreateDialog').then((module) => module.BoardCreateDialog))

const CreateProjectDialog = lazyDoorway(() =>
  import('../../components/shared/CreateProjectDialog').then((module) => module.CreateProjectDialog))

type ProjectsNavDialogsProps = {
  boardCreateBoards: BoardRecord[]
  boardCreateProjectId: string | null
  createOpen: boolean
  onBoardCreated: (board: BoardRecord) => void
  onCloseBoardCreate: () => void
  onCloseCreate: () => void
}

/**
 * The Projects sidebar's dialogs, one JSX block — mirrors
 * `SidebarDialogs.tsx`, the same pattern for the channels-shell sidebar.
 * Editing and deleting a project are Settings › General's, not the sidebar's.
 */
export const ProjectsNavDialogs = ({
  boardCreateBoards,
  boardCreateProjectId,
  createOpen,
  onBoardCreated,
  onCloseBoardCreate,
  onCloseCreate,
}: ProjectsNavDialogsProps) => {
  // New board is a "+" among the menu's rows, and a row action has nowhere to
  // say a press is coming. So the dialog is fetched once the menu is up, and
  // the press finds it loaded.
  useEffect(() => { preloadWhenIdle(BoardCreateDialog, CreateProjectDialog) }, [])

  const native = readNativeShellInfo()?.menuColumns === 1
  return (
    <>
      {native && createOpen
        ? <NativePhoneChat path="/compose/project" close={onCloseCreate} />
        : createOpen ? (
          <Suspense fallback={null}>
            <CreateProjectDialog onClose={onCloseCreate} open />
          </Suspense>
        ) : null}
      {boardCreateProjectId ? (
        <Suspense fallback={null}>
          <BoardCreateDialog
            boards={boardCreateBoards}
            onClose={onCloseBoardCreate}
            onCreated={onBoardCreated}
            open
            projectId={boardCreateProjectId}
          />
        </Suspense>
      ) : null}
    </>
  )
}
