import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KanbanBoard } from '../../../components/features/projects/kanban/KanbanBoard'
import { Dialog } from '../../../components/shared/Dialog'
import { QueryState } from '../../../components/shared/QueryState'
import { useBoardTasks, type BoardRecord, type BoardTaskRecord } from '../../../facades/boards/hooks'
import { BoardRemovalSection } from './BoardRemovalSection'

/** The existing board renderer, frozen, reached from Settings → Archived boards. */
export const ArchivedBoardSection = ({ board, boards, canModify, projectId }: {
  board: BoardRecord
  boards: BoardRecord[]
  canModify: boolean
  projectId: string
}) => {
  const { t } = useTranslation('projects')
  const tasks = useBoardTasks(projectId, board.id)
  const [selected, setSelected] = useState<BoardTaskRecord | null>(null)
  return (
    <>
      <p className="text-sm text-[color:var(--tx2)]">{t('boardRemoval.archivedNotice')}</p>
      <QueryState query={tasks} loadingLabel={t('board.loadingTasks')} errorLabel={t('board.tasksError')}>
        {() => (
          <div className="h-[65vh] min-h-80">
            <KanbanBoard
              boardId={board.id} columns={board.columns} projectId={projectId}
              tasks={tasks.data?.tasks ?? []} showProject={false} projectNameById={{}}
              onMoveTask={() => undefined} onOpenTask={setSelected} showArchived readOnly
            />
          </div>
        )}
      </QueryState>
      {canModify ? <BoardRemovalSection board={board} boards={boards} projectId={projectId} /> : null}
      <Dialog open={Boolean(selected)} onClose={() => setSelected(null)} title={selected?.title ?? t('boardRemoval.archivedBoards')}>
        <div className="whitespace-pre-wrap break-words text-sm">{selected?.detail ?? selected?.purpose}</div>
      </Dialog>
    </>
  )
}
