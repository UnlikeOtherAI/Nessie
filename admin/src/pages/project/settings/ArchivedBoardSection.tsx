import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BoardEpicsProvider } from '../../../components/features/projects/kanban/board-epics'
import { KanbanBoard } from '../../../components/features/projects/kanban/KanbanBoard'
import { TaskDescriptionField } from '../../../components/features/projects/kanban/TaskDescriptionField'
import { TaskCommentsSection } from '../../../components/features/projects/kanban/TaskCommentsSection'
import { TaskAttachmentsSection } from '../../../components/features/projects/kanban/TaskAttachmentsSection'
import { TaskChecklistTab } from '../../../components/features/projects/kanban/TaskChecklistTab'
import { TaskEvalsSection } from '../../../components/features/projects/kanban/TaskEvalsSection'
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
            <BoardEpicsProvider epics={tasks.data?.epics ?? []}>
            <KanbanBoard
              boardId={board.id}
              columns={board.columns}
              tasks={tasks.data?.tasks ?? []} showProject={false} projectNameById={{}}
              onMoveTask={() => undefined}
              onOpenTask={({ id }) => setSelected(tasks.data?.tasks.find((task) => task.id === id) ?? null)}
              showArchived readOnly
            />
            </BoardEpicsProvider>
          </div>
        )}
      </QueryState>
      {canModify ? <BoardRemovalSection board={board} boards={boards} projectId={projectId} /> : null}
      <Dialog
        open={Boolean(selected)} onClose={() => setSelected(null)} size="xl"
        title={selected?.title ?? t('boardRemoval.archivedBoards')}
      >
        {selected ? <div className="grid gap-5">
          {selected.purpose ? <p className="whitespace-pre-wrap text-sm">{selected.purpose}</p> : null}
          <TaskDescriptionField canEdit={false} createMode={false} onChange={() => undefined} taskId={selected.id} value={selected.detail ?? ''} />
          <TaskEvalsSection canEdit={false} projectId={projectId} taskId={selected.id} />
          <TaskChecklistTab readOnly taskId={selected.id} />
          <TaskAttachmentsSection canEdit={false} taskId={selected.id} />
          <TaskCommentsSection
            canComment={false} readOnly externalLink={selected.externalLink}
            projectId={projectId} taskId={selected.id}
          />
        </div> : null}
      </Dialog>
    </>
  )
}
